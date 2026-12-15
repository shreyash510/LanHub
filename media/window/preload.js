// LAN Chess window: gives the chat page the same small API it has inside VS Code.
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

let saved;
contextBridge.exposeInMainWorld('acquireVsCodeApi', () => ({
  postMessage: (m) => ipcRenderer.send('toExt', m),
  getState: () => saved,
  setState: (s) => {
    saved = s;
  },
}));
// Lets the page know it is in its own window (it then shows the window bar).
contextBridge.exposeInMainWorld('lanChessWindow', true);

ipcRenderer.on('fromExt', (_e, m) => window.postMessage(m, '*'));
