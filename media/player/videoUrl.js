// LAN Chess · Media: videoUrl.js
// Brought over from vscode-media (built from its TypeScript source). Runs inside Electron.
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.videoFromUrl = videoFromUrl;
const youtube_1 = require("./youtube");
/** If `url` is a YouTube video page (/watch or /shorts), returns its id (+ start time). */
function videoFromUrl(url) {
    try {
        const u = new URL(url);
        if (!/(^|\.)youtube\.com$/.test(u.hostname) || !(u.pathname === '/watch' || u.pathname.startsWith('/shorts/'))) {
            return undefined;
        }
    }
    catch {
        return undefined;
    }
    const item = youtube_1.youtubeProvider.parse(url);
    return item ? { id: item.id, start: item.startSeconds } : undefined;
}
