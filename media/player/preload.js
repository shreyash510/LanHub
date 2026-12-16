// LAN Chess · Media: preload.js
// Brought over from vscode-media (built from its TypeScript source). Runs inside Electron.
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const electron_1 = require("electron");
/** Tiny, safe API the card page can call (window.cardApi). */
electron_1.contextBridge.exposeInMainWorld('cardApi', {
    close: () => electron_1.ipcRenderer.send('card:close'),
    togglePin: () => electron_1.ipcRenderer.invoke('card:togglePin'),
    openExternal: (url) => electron_1.ipcRenderer.send('card:openExternal', url),
    /** The owner blocked embedding: play the normal youtube.com page in the card instead. */
    embedBlocked: (atSeconds) => electron_1.ipcRenderer.send('card:embedBlocked', atSeconds),
    /** Save / unsave the current video. */
    toggleSave: () => electron_1.ipcRenderer.send('card:toggleSave'),
    /** Called with { transparency, darkness, alwaysOnTop } whenever settings change. */
    onSettings: (cb) => {
        electron_1.ipcRenderer.on('card:settings', (_e, s) => cb(s));
    },
    /** Called with true/false: is the current video saved? */
    onSaved: (cb) => {
        electron_1.ipcRenderer.on('card:saved', (_e, saved) => cb(!!saved));
    },
});
