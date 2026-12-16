// LAN Chess · Media: home.js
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
exports.HomeWindow = void 0;
const electron_1 = require("electron");
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const settings_1 = require("./settings");
const videoUrl_1 = require("./videoUrl");
const HOME_URL = 'https://www.youtube.com/';
const MIN_WIDTH = 320;
const MIN_HEIGHT = 200;
/** Below this content size, compact mode makes the video fill the window. */
const COMPACT_WIDTH = 700;
const COMPACT_HEIGHT = 450;
/** Waits for the player and fills the window with it (in-window fullscreen). */
const FILL_PLAYER_SCRIPT = `new Promise((resolve) => {
  let tries = 0;
  const go = () => {
    const p = document.querySelector('#movie_player');
    if (!p) { if (++tries < 40) { setTimeout(go, 250); } else { resolve('no player'); } return; }
    if (document.fullscreenElement) { resolve('already'); return; }
    p.requestFullscreen().then(() => resolve('ok'), (e) => resolve('failed: ' + e));
  };
  go();
})`;
const UNFILL_PLAYER_SCRIPT = `document.fullscreenElement ? document.exitFullscreen().then(() => 'ok') : 'none'`;
const boundsFile = () => path.join(electron_1.app.getPath('userData'), 'youtube-window.json');
/** Last size/position of the YouTube window, if it still fits on a connected screen. */
function loadBounds() {
    try {
        const b = JSON.parse(fs.readFileSync(boundsFile(), 'utf8'));
        if (![b.x, b.y, b.width, b.height].every(Number.isFinite)) {
            return undefined;
        }
        const visible = electron_1.screen.getAllDisplays().some((d) => {
            const a = d.workArea;
            return b.x < a.x + a.width - 40 && b.x + b.width > a.x + 40 && b.y >= a.y - 10 && b.y < a.y + a.height - 40;
        });
        return visible
            ? { ...b, width: Math.max(MIN_WIDTH, b.width), height: Math.max(MIN_HEIGHT, b.height) }
            : undefined;
    }
    catch {
        return undefined;
    }
}
function saveBounds(b) {
    try {
        fs.mkdirSync(path.dirname(boundsFile()), { recursive: true });
        fs.writeFileSync(boundsFile(), JSON.stringify(b));
    }
    catch {
        // Not critical.
    }
}
/** Hosts the YouTube Home window may navigate to (YouTube itself + Google sign-in/consent). */
const ALLOWED_HOSTS = /(^|\.)(youtube\.com|google\.com|google\.[a-z.]+|gstatic\.com|youtube-nocookie\.com|consent\.youtube\.com)$/;
function isAllowedHost(url) {
    try {
        const u = new URL(url);
        return u.protocol === 'https:' && ALLOWED_HOSTS.test(u.hostname);
    }
    catch {
        return false;
    }
}
/**
 * The "YouTube Home" window: real youtube.com (works signed out). Videos play
 * right in this window (default) or, if the user chose so, in the floating card.
 * Cookies persist in its own session.
 */
class HomeWindow {
    openVideo;
    onWatchedInWindow;
    win;
    settings = settings_1.DEFAULT_SETTINGS;
    dimCssKey;
    /** Last video reported as watched in this window (avoids duplicate Recent entries). */
    lastWatchedId;
    get toCard() {
        return this.settings.youtubeVideosIn === 'card';
    }
    /** Same-window mode: tell the extension so the video lands in Recent. */
    reportWatched(url) {
        const v = (0, videoUrl_1.videoFromUrl)(url);
        if (v && v.id !== this.lastWatchedId) {
            this.lastWatchedId = v.id;
            this.onWatchedInWindow(url);
        }
    }
    /** Transparency + darkness from the sidebar settings (same as the card). */
    applySettings(s) {
        this.settings = s;
        if (!this.win) {
            return;
        }
        this.win.setOpacity(1 - s.transparency / 100);
        this.win.setAlwaysOnTop(s.alwaysOnTop, 'floating');
        void this.applyDarkness();
        void this.updateCompact(true);
    }
    /** True while compact mode has made the player fill the window. */
    playerFilled = false;
    isSmall() {
        const [cw, ch] = this.win?.getContentSize() ?? [0, 0];
        return cw < COMPACT_WIDTH || ch < COMPACT_HEIGHT;
    }
    /**
     * Compact mode for small windows:
     *  - zoom the page out (min 50%) so YouTube's top bar takes less room;
     *  - on a video page, make the player fill the window (fullscreen stays
     *    inside the window because it is not fullscreenable).
     * `newPage` = a page/video was just loaded, so (re)apply the player fill.
     */
    async updateCompact(newPage = false) {
        const w = this.win;
        if (!w || w.isDestroyed()) {
            return;
        }
        const on = this.settings.youtubeCompact;
        const [cw] = w.getContentSize();
        w.webContents.setZoomFactor(on ? Math.min(1, Math.max(0.5, cw / 1000)) : 1);
        const wantFill = on && this.isSmall() && !!(0, videoUrl_1.videoFromUrl)(w.webContents.getURL());
        if (wantFill && (newPage || !this.playerFilled)) {
            const r = await w.webContents.executeJavaScript(FILL_PLAYER_SCRIPT, true).catch((e) => String(e));
            this.playerFilled = r === 'ok' || r === 'already';
            console.log(`[home] compact: zoom ${w.webContents.getZoomFactor().toFixed(2)}, fill player: ${r}`);
        }
        else if (!wantFill && this.playerFilled) {
            await w.webContents.executeJavaScript(UNFILL_PLAYER_SCRIPT, true).catch(() => undefined);
            this.playerFilled = false;
        }
    }
    /** Darkness = a click-through black layer over the whole page. */
    async applyDarkness() {
        const wc = this.win?.webContents;
        if (!wc) {
            return;
        }
        if (this.dimCssKey) {
            await wc.removeInsertedCSS(this.dimCssKey).catch(() => undefined);
            this.dimCssKey = undefined;
        }
        const d = this.settings.darkness / 100;
        if (d > 0) {
            this.dimCssKey = await wc
                .insertCSS(`html::after{content:"";position:fixed;inset:0;background:#000;opacity:${d};pointer-events:none;z-index:2147483647}`)
                .catch(() => undefined);
        }
    }
    constructor(
    /** Card mode: play this video in the floating card. */
    openVideo, 
    /** Window mode: a video started playing in this window. */
    onWatchedInWindow) {
        this.openVideo = openVideo;
        this.onWatchedInWindow = onWatchedInWindow;
        // The preload asks on each click whether to redirect videos to the card.
        electron_1.ipcMain.on('home:shouldIntercept', (e) => {
            e.returnValue = !!this.win && e.sender === this.win.webContents && this.toCard;
        });
        electron_1.ipcMain.on('home:openVideo', (e, url) => {
            if (!this.win || e.sender !== this.win.webContents || typeof url !== 'string') {
                return;
            }
            const v = (0, videoUrl_1.videoFromUrl)(url);
            if (v) {
                this.openVideo(v.id, v.start, url);
            }
        });
    }
    show() {
        if (this.win) {
            if (this.win.isMinimized()) {
                this.win.restore();
            }
            this.win.focus();
            return;
        }
        const saved = loadBounds();
        const w = new electron_1.BrowserWindow({
            width: saved?.width ?? 1180,
            height: saved?.height ?? 780,
            ...(saved ? { x: saved.x, y: saved.y } : {}),
            // Small enough to keep a tiny player in a corner while coding.
            minWidth: MIN_WIDTH,
            minHeight: MIN_HEIGHT,
            // YouTube's fullscreen button then fills this window only, not the whole screen.
            fullscreenable: false,
            title: 'YouTube — LAN Chess',
            backgroundColor: '#0f0f0f',
            autoHideMenuBar: true,
            show: false,
            webPreferences: {
                preload: path.join(__dirname, 'homePreload.js'),
                partition: 'persist:lan-chess-media-youtube',
                contextIsolation: true,
                sandbox: true,
                nodeIntegration: false,
            },
        });
        w.setMenuBarVisibility(false);
        w.setOpacity(1 - this.settings.transparency / 100);
        w.setAlwaysOnTop(this.settings.alwaysOnTop, 'floating');
        w.once('ready-to-show', () => w.show());
        // Remember size/position for next time.
        let saveTimer;
        const remember = () => {
            clearTimeout(saveTimer);
            saveTimer = setTimeout(() => {
                if (!w.isDestroyed() && !w.isMinimized() && !w.isMaximized()) {
                    saveBounds(w.getBounds());
                }
            }, 400);
        };
        w.on('resize', remember);
        w.on('move', remember);
        // Compact mode follows the window size.
        let compactTimer;
        w.on('resize', () => {
            clearTimeout(compactTimer);
            compactTimer = setTimeout(() => void this.updateCompact(), 200);
        });
        w.webContents.on('did-finish-load', () => {
            this.playerFilled = false;
            void this.updateCompact(true);
        });
        // User left fullscreen (Esc / YouTube button): don't force it back until the next video.
        w.webContents.on('leave-html-full-screen', () => {
            this.playerFilled = false;
        });
        w.on('close', () => {
            if (!w.isMinimized() && !w.isMaximized()) {
                saveBounds(w.getBounds());
            }
        });
        w.on('closed', () => {
            clearTimeout(saveTimer);
            this.win = undefined;
            this.dimCssKey = undefined;
        });
        // Inserted CSS is per document, so re-apply darkness after each full page load.
        w.webContents.on('dom-ready', () => {
            this.dimCssKey = undefined;
            void this.applyDarkness();
        });
        // Popups / foreign links → system browser.
        w.webContents.setWindowOpenHandler(({ url }) => {
            const v = (0, videoUrl_1.videoFromUrl)(url);
            if (v && this.toCard) {
                this.openVideo(v.id, v.start, url);
            }
            else if (v) {
                void w.loadURL(url);
            }
            else if (url.startsWith('https://')) {
                void electron_1.shell.openExternal(url);
            }
            return { action: 'deny' };
        });
        w.webContents.on('will-navigate', (e, url) => {
            const v = (0, videoUrl_1.videoFromUrl)(url);
            if (v && this.toCard) {
                e.preventDefault();
                this.openVideo(v.id, v.start, url);
            }
            else if (v) {
                this.reportWatched(url);
            }
            else if (!isAllowedHost(url)) {
                e.preventDefault();
                if (url.startsWith('https://')) {
                    void electron_1.shell.openExternal(url);
                }
            }
        });
        // In-app (SPA) navigation to a video. Window mode: just record it.
        // Card mode: fallback for navigation the click hook didn't catch, e.g. keyboard.
        w.webContents.on('did-navigate-in-page', (_e, url) => {
            const v = (0, videoUrl_1.videoFromUrl)(url);
            if (!v) {
                // Left a video page (e.g. back to Home): compact zoom still applies.
                void this.updateCompact();
                return;
            }
            if (!this.toCard) {
                this.reportWatched(url);
                void this.updateCompact(true);
                return;
            }
            this.openVideo(v.id, v.start, url);
            const nav = w.webContents.navigationHistory;
            if (nav.canGoBack()) {
                nav.goBack();
            }
            else {
                void w.loadURL(HOME_URL);
            }
        });
        w.webContents.on('did-fail-load', (_e, code, desc, url) => console.error(`[home] load failed ${code} ${desc} ${url}`));
        void w.loadURL(HOME_URL);
        this.win = w;
        maybeSelfTest(w);
    }
}
exports.HomeWindow = HomeWindow;
/**
 * Dev aid: VSCODE_MEDIA_HOME_TEST=<file.png> screenshots the home window after
 * load, then clicks the first video link (to verify click → card).
 */
function maybeSelfTest(w) {
    const file = process.env.VSCODE_MEDIA_HOME_TEST;
    if (!file) {
        return;
    }
    const searchUrl = process.env.VSCODE_MEDIA_HOME_TEST_URL;
    if (searchUrl) {
        w.webContents.once('did-finish-load', () => void w.loadURL(searchUrl));
    }
    if (process.env.VSCODE_MEDIA_HOME_TEST_SIZE) {
        const [tw, th] = process.env.VSCODE_MEDIA_HOME_TEST_SIZE.split('x').map(Number);
        w.once('show', () => {
            setTimeout(() => {
                w.setSize(tw, th);
                console.log(`[home] self-test asked ${tw}x${th}, got ${w.getSize().join('x')}, visible=${w.isVisible()}, fullscreenable=${w.isFullScreenable()}`);
            }, 1500);
        });
    }
    setTimeout(async () => {
        const img = await w.webContents.capturePage();
        require('fs').writeFileSync(file, img.toPNG());
        const clicked = await w.webContents.executeJavaScript(`(() => { const a = document.querySelector('a[href*="/watch?v="]'); if (a) { a.click(); return a.href; } return null; })()`);
        console.log(`[home] self-test onTop=${w.isAlwaysOnTop()} screenshot ${file}; clicked ${clicked}; url now ${w.webContents.getURL()}`);
        if (process.env.VSCODE_MEDIA_HOME_TEST_FS) {
            setTimeout(async () => {
                const before = w.getSize().join('x');
                const r = await w.webContents
                    .executeJavaScript(`new Promise(r => { const p = document.querySelector('#movie_player'); if (!p) return r('no player'); p.requestFullscreen().then(() => r('fullscreen element=' + !!document.fullscreenElement), e => r('err ' + e)); })`, true)
                    .catch((e) => String(e));
                setTimeout(() => {
                    console.log(`[home] self-test fullscreen: ${r}; window before ${before}, after ${w.getSize().join('x')}, osFullScreen=${w.isFullScreen()}`);
                }, 800);
            }, 6000);
        }
    }, Number(process.env.VSCODE_MEDIA_HOME_TEST_DELAY ?? 10000));
}
