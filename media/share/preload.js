// LAN Chess screen sharing: the small, safe API the sharing pages can use (window.share).
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('share', {
  /** Screens and windows that can be shared. */
  sources: () => ipcRenderer.invoke('sources'),
  /** Streaming: the screen to take the computer's sound from. */
  screenId: () => ipcRenderer.invoke('screenId'),
  /** Make the sharer window a small bar. */
  compact: () => ipcRenderer.send('compact'),
  /** Remember what was picked (only a whole screen can be controlled). */
  chosen: (c) => ipcRenderer.send('chosen', c),
  /** Make the bar taller or shorter. */
  barHeight: (h) => ipcRenderer.send('barHeight', h),
  /** Sharer allowed (true) or ended (false) remote control. */
  control: (on) => ipcRenderer.send('control', !!on),
  /** One mouse or key event from the person in control. */
  input: (ev) => ipcRenderer.send('input', ev),
  /** A message to the extension. */
  send: (m) => ipcRenderer.send('toExt', m),
  /** Messages from the extension. */
  on: (cb) => ipcRenderer.on('fromExt', (_e, m) => cb(m)),
});
