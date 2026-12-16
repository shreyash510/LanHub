// LAN Chess · Media: browserWindow.js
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
exports.BrowserWin = void 0;
const electron_1 = require("electron");
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const settings_1 = require("./settings");
const addressBar_1 = require("./addressBar");
const TOOLBAR_HEIGHT = 40;
const MIN_WIDTH = 360;
const MIN_HEIGHT = 240;
const PARTITION = 'persist:lan-chess-media-browser';
const boundsFile = () => path.join(electron_1.app.getPath('userData'), 'browser-window.json');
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
        return visible ? { ...b, width: Math.max(MIN_WIDTH, b.width), height: Math.max(MIN_HEIGHT, b.height) } : undefined;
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
/**
 * A small general-purpose browser: toolbar (back/forward/reload/home + address
 * bar that searches Google or opens a site) above the page. Its own cookie
 * profile; camera/mic/location/notification requests are denied.
 */
class BrowserWin {
    win;
    toolbar;
    page;
    settings = settings_1.DEFAULT_SETTINGS;
    dimCssKey;
    pageFullscreen = false;
    constructor() {
        const fromToolbar = (e) => !!this.toolbar && e.sender === this.toolbar.webContents;
        electron_1.ipcMain.on('browser:go', (e, input) => {
            if (fromToolbar(e) && typeof input === 'string') {
                this.navigate((0, addressBar_1.toUrl)(input));
            }
        });
        electron_1.ipcMain.on('browser:back', (e) => fromToolbar(e) && this.page?.webContents.navigationHistory.goBack());
        electron_1.ipcMain.on('browser:forward', (e) => fromToolbar(e) && this.page?.webContents.navigationHistory.goForward());
        electron_1.ipcMain.on('browser:reload', (e) => fromToolbar(e) && this.page?.webContents.reload());
        electron_1.ipcMain.on('browser:home', (e) => fromToolbar(e) && this.navigate(addressBar_1.HOME_PAGE));
        electron_1.ipcMain.on('browser:focusPage', (e) => fromToolbar(e) && this.page?.webContents.focus());
    }
    /** Transparency, darkness and keep-on-top (shared with the YouTube window). */
    applySettings(s) {
        this.settings = s;
        if (!this.win) {
            return;
        }
        this.win.setOpacity(1 - s.transparency / 100);
        this.win.setAlwaysOnTop(s.alwaysOnTop, 'floating');
        void this.applyDarkness();
    }
    show() {
        if (this.win) {
            if (this.win.isMinimized()) {
                this.win.restore();
            }
            this.win.focus();
            return;
        }
        this.configureSession();
        const saved = loadBounds();
        const win = new electron_1.BaseWindow({
            width: saved?.width ?? 1000,
            height: saved?.height ?? 720,
            ...(saved ? { x: saved.x, y: saved.y } : {}),
            minWidth: MIN_WIDTH,
            minHeight: MIN_HEIGHT,
            // Page fullscreen (videos) fills this window only, not the screen.
            fullscreenable: false,
            title: 'Browser — LAN Chess',
            backgroundColor: '#1f1f1f',
            autoHideMenuBar: true,
        });
        const toolbar = new electron_1.WebContentsView({
            webPreferences: {
                preload: path.join(__dirname, 'browserPreload.js'),
                contextIsolation: true,
                sandbox: true,
                nodeIntegration: false,
            },
        });
        const page = new electron_1.WebContentsView({
            webPreferences: { partition: PARTITION, contextIsolation: true, sandbox: true, nodeIntegration: false },
        });
        win.contentView.addChildView(page);
        win.contentView.addChildView(toolbar);
        this.win = win;
        this.toolbar = toolbar;
        this.page = page;
        this.layout();
        win.on('resize', () => this.layout());
        win.setOpacity(1 - this.settings.transparency / 100);
        win.setAlwaysOnTop(this.settings.alwaysOnTop, 'floating');
        // Remember size/position.
        let saveTimer;
        const remember = () => {
            clearTimeout(saveTimer);
            saveTimer = setTimeout(() => {
                if (!win.isDestroyed() && !win.isMinimized() && !win.isMaximized()) {
                    saveBounds(win.getBounds());
                }
            }, 400);
        };
        win.on('resize', remember);
        win.on('move', remember);
        win.on('close', () => {
            if (!win.isMinimized() && !win.isMaximized()) {
                saveBounds(win.getBounds());
            }
        });
        win.on('closed', () => {
            clearTimeout(saveTimer);
            // Views are not destroyed with a BaseWindow; close them explicitly.
            if (!toolbar.webContents.isDestroyed()) {
                toolbar.webContents.close();
            }
            if (!page.webContents.isDestroyed()) {
                page.webContents.close();
            }
            this.win = this.toolbar = this.page = undefined;
            this.dimCssKey = undefined;
        });
        const wc = page.webContents;
        // Popups (target=_blank, window.open) open in this same view.
        wc.setWindowOpenHandler(({ url }) => {
            if ((0, addressBar_1.isBrowsable)(url)) {
                void wc.loadURL(url);
            }
            return { action: 'deny' };
        });
        wc.on('will-navigate', (e, url) => {
            if (!(0, addressBar_1.isBrowsable)(url)) {
                e.preventDefault();
            }
        });
        for (const ev of ['did-navigate', 'did-navigate-in-page', 'did-start-loading', 'did-stop-loading']) {
            wc.on(ev, () => this.pushState());
        }
        wc.on('page-title-updated', (_e, title) => {
            win.setTitle(title ? `${title} — Browser` : 'Browser — LAN Chess');
        });
        wc.on('dom-ready', () => {
            this.dimCssKey = undefined;
            void this.applyDarkness();
        });
        // Page fullscreen (e.g. a video): hide the toolbar and let the page fill the window.
        wc.on('enter-html-full-screen', () => {
            this.pageFullscreen = true;
            this.layout();
        });
        wc.on('leave-html-full-screen', () => {
            this.pageFullscreen = false;
            this.layout();
        });
        // Keyboard shortcuts while the page has focus.
        wc.on('before-input-event', (e, input) => {
            if (input.type !== 'keyDown') {
                return;
            }
            const key = input.key.toLowerCase();
            if ((input.control || input.meta) && key === 'l') {
                e.preventDefault();
                toolbar.webContents.focus();
                toolbar.webContents.send('browser:focusAddress');
            }
            else if (input.alt && key === 'arrowleft') {
                wc.navigationHistory.goBack();
            }
            else if (input.alt && key === 'arrowright') {
                wc.navigationHistory.goForward();
            }
            else if (key === 'f5' || ((input.control || input.meta) && key === 'r')) {
                e.preventDefault();
                wc.reload();
            }
        });
        void toolbar.webContents.loadFile(path.join(__dirname, 'browser-toolbar.html'));
        toolbar.webContents.once('did-finish-load', () => {
            this.pushState();
            // Start with the cursor in the address bar.
            toolbar.webContents.focus();
            toolbar.webContents.send('browser:focusAddress');
        });
        this.navigate(addressBar_1.HOME_PAGE);
        maybeSelfTest(this);
    }
    /** For the dev self-test only. */
    get pageContents() {
        return this.page?.webContents;
    }
    /** For the dev self-test only. */
    get toolbarContents() {
        return this.toolbar?.webContents;
    }
    navigate(url) {
        if (this.page && (0, addressBar_1.isBrowsable)(url)) {
            void this.page.webContents.loadURL(url);
        }
    }
    layout() {
        if (!this.win || !this.toolbar || !this.page) {
            return;
        }
        const { width, height } = this.win.getContentBounds();
        const bar = this.pageFullscreen ? 0 : TOOLBAR_HEIGHT;
        this.toolbar.setVisible(!this.pageFullscreen);
        this.toolbar.setBounds({ x: 0, y: 0, width, height: TOOLBAR_HEIGHT });
        this.page.setBounds({ x: 0, y: bar, width, height: Math.max(0, height - bar) });
    }
    pushState() {
        const wc = this.page?.webContents;
        if (!wc || wc.isDestroyed() || !this.toolbar || this.toolbar.webContents.isDestroyed()) {
            return;
        }
        this.toolbar.webContents.send('browser:state', {
            url: wc.getURL(),
            canGoBack: wc.navigationHistory.canGoBack(),
            canGoForward: wc.navigationHistory.canGoForward(),
            loading: wc.isLoading(),
        });
    }
    async applyDarkness() {
        const wc = this.page?.webContents;
        if (!wc || wc.isDestroyed()) {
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
    sessionConfigured = false;
    /** Deny camera/mic/location/notifications etc.; allow only harmless ones. */
    configureSession() {
        if (this.sessionConfigured) {
            return;
        }
        this.sessionConfigured = true;
        const ses = electron_1.session.fromPartition(PARTITION);
        const allowed = new Set(['fullscreen', 'clipboard-sanitized-write', 'pointerLock']);
        ses.setPermissionRequestHandler((_wc, permission, callback) => callback(allowed.has(permission)));
        ses.setPermissionCheckHandler((_wc, permission) => allowed.has(permission));
    }
}
exports.BrowserWin = BrowserWin;
/** Dev aid: VSCODE_MEDIA_BROWSER_TEST=<file.png> searches, screenshots and logs state. */
function maybeSelfTest(b) {
    const file = process.env.VSCODE_MEDIA_BROWSER_TEST;
    const wc = b.pageContents;
    if (!file || !wc) {
        return;
    }
    setTimeout(() => {
        b.navigate((0, addressBar_1.toUrl)(process.env.VSCODE_MEDIA_BROWSER_TEST_QUERY ?? 'vscode extensions'));
        setTimeout(async () => {
            const img = await wc.capturePage();
            fs.writeFileSync(file, img.toPNG());
            const tb = b.toolbarContents;
            if (tb) {
                fs.writeFileSync(file.replace(/\.png$/, '-toolbar.png'), (await tb.capturePage()).toPNG());
            }
            console.log(`[browser] self-test url=${wc.getURL()} title=${wc.getTitle()} canGoBack=${wc.navigationHistory.canGoBack()}`);
        }, 5000);
    }, 3000);
}
