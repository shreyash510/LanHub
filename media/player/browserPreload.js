// LAN Chess · Media: browserPreload.js
// Brought over from vscode-media (built from its TypeScript source). Runs inside Electron.
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const electron_1 = require("electron");
/** Bridge for the browser window's toolbar (media/browser-toolbar.html). */
electron_1.contextBridge.exposeInMainWorld('browserApi', {
    go: (input) => electron_1.ipcRenderer.send('browser:go', String(input ?? '')),
    back: () => electron_1.ipcRenderer.send('browser:back'),
    forward: () => electron_1.ipcRenderer.send('browser:forward'),
    reload: () => electron_1.ipcRenderer.send('browser:reload'),
    home: () => electron_1.ipcRenderer.send('browser:home'),
    focusPage: () => electron_1.ipcRenderer.send('browser:focusPage'),
    onState: (cb) => {
        electron_1.ipcRenderer.on('browser:state', (_e, s) => cb(s));
    },
    onFocusAddress: (cb) => {
        electron_1.ipcRenderer.on('browser:focusAddress', () => cb());
    },
});
