// LAN Chess · Media: settings.js
// Brought over from vscode-media (built from its TypeScript source). Runs inside Electron.
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SECTION = exports.DEFAULT_SETTINGS = void 0;
exports.normalizeSettings = normalizeSettings;
exports.DEFAULT_SETTINGS = {
    transparency: 0,
    darkness: 0,
    alwaysOnTop: true,
    youtubeCompact: true,
    youtubeVideosIn: 'window',
};
exports.SECTION = 'vscodeMedia.card';
const clamp = (n, min, max, def) => {
    const v = Number(n);
    return Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : def;
};
/** Validates/clamps any input into a safe CardSettings object. */
function normalizeSettings(raw) {
    return {
        transparency: clamp(raw?.transparency, 0, 95, exports.DEFAULT_SETTINGS.transparency),
        darkness: clamp(raw?.darkness, 0, 80, exports.DEFAULT_SETTINGS.darkness),
        alwaysOnTop: typeof raw?.alwaysOnTop === 'boolean' ? raw.alwaysOnTop : exports.DEFAULT_SETTINGS.alwaysOnTop,
        youtubeCompact: typeof raw?.youtubeCompact === 'boolean' ? raw.youtubeCompact : exports.DEFAULT_SETTINGS.youtubeCompact,
        youtubeVideosIn: raw?.youtubeVideosIn === 'card' ? 'card' : 'window',
    };
}
