// LAN Chess screen sharing: the small, safe API the sharing pages can use (window.share).
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('share', {
  /** Screens and windows that can be shared. */
  sources: () => ipcRenderer.invoke('sources'),
  /** Make the sharer window a small bar. */
  compact: () => ipcRenderer.send('compact'),
  /** A message to the extension. */
  send: (m) => ipcRenderer.send('toExt', m),
  /** Messages from the extension. */
  on: (cb) => ipcRenderer.on('fromExt', (_e, m) => cb(m)),
});
