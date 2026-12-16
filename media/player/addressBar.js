// LAN Chess · Media: addressBar.js
// Brought over from vscode-media (built from its TypeScript source). Runs inside Electron.
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.HOME_PAGE = void 0;
exports.searchUrl = searchUrl;
exports.toUrl = toUrl;
exports.isBrowsable = isBrowsable;
/**
 * Turns what the user typed in the browser's address bar into a URL:
 *  - full http(s) URLs are used as-is;
 *  - things that look like a site ("github.com", "localhost:3000/x") get a scheme;
 *  - everything else becomes a Google search.
 * Other schemes (file:, javascript:, data:, …) are never navigated to; they are searched instead.
 */
exports.HOME_PAGE = 'https://www.google.com/';
function searchUrl(query) {
    return `https://www.google.com/search?q=${encodeURIComponent(query)}`;
}
function toUrl(input) {
    const text = input.trim();
    if (!text) {
        return exports.HOME_PAGE;
    }
    if (/^https?:\/\//i.test(text)) {
        try {
            return new URL(text).toString();
        }
        catch {
            return searchUrl(text);
        }
    }
    if (/\s/.test(text) || /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(text)) {
        // Contains spaces, or has a non-http scheme like "file:" / "javascript:".
        return searchUrl(text);
    }
    const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/.*)?$/i.test(text);
    const looksLikeHost = /^([a-z0-9-]+\.)+[a-z]{2,}(:\d+)?(\/.*)?$/i.test(text) || /^\d{1,3}(\.\d{1,3}){3}(:\d+)?(\/.*)?$/.test(text);
    if (local || looksLikeHost) {
        try {
            return new URL(`${local ? 'http' : 'https'}://${text}`).toString();
        }
        catch {
            return searchUrl(text);
        }
    }
    return searchUrl(text);
}
/** Only http(s) pages may be shown in the browser window. */
function isBrowsable(url) {
    try {
        const p = new URL(url).protocol;
        return p === 'http:' || p === 'https:';
    }
    catch {
        return false;
    }
}
