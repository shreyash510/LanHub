// LAN Chess · Media: homePreload.js
// Brought over from vscode-media (built from its TypeScript source). Runs inside Electron.
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const electron_1 = require("electron");
/**
 * Preload for the YouTube Home window.
 * Catches clicks on video links (before YouTube's own router handles them)
 * and, if the user chose "play in the floating card", sends the video there instead.
 */
function isVideoUrl(u) {
    return /(^|\.)youtube\.com$/.test(u.hostname) && (u.pathname === '/watch' || u.pathname.startsWith('/shorts/'));
}
window.addEventListener('click', (e) => {
    // Let modified clicks (new tab etc.) and non-left clicks behave normally.
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) {
        return;
    }
    for (const el of e.composedPath()) {
        if (el instanceof HTMLAnchorElement && el.href) {
            let u;
            try {
                u = new URL(el.href, location.href);
            }
            catch {
                return;
            }
            // Only redirect when the user chose "play in the floating card".
            if (isVideoUrl(u) && electron_1.ipcRenderer.sendSync('home:shouldIntercept')) {
                e.preventDefault();
                e.stopImmediatePropagation();
                electron_1.ipcRenderer.send('home:openVideo', u.href);
            }
            return;
        }
    }
}, true);
