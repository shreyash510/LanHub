// LAN Chess · Media: watchFallback.js
// Brought over from vscode-media (built from its TypeScript source). Runs inside Electron.
"use strict";
/**
 * Fallback for videos whose owners disabled embedding (YouTube errors 101/150/153).
 * The card window loads the normal youtube.com watch page instead (not an embed,
 * so YouTube allows playback) and makes the player fill the card.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.WATCH_PAGE_SCRIPT = exports.WATCH_PAGE_CSS = exports.EMBED_BLOCKED_ERRORS = void 0;
exports.watchPageUrl = watchPageUrl;
exports.isWatchModeHost = isWatchModeHost;
exports.watchDimCss = watchDimCss;
exports.EMBED_BLOCKED_ERRORS = new Set([101, 150, 153]);
function watchPageUrl(id, start) {
    const u = new URL('https://www.youtube.com/watch');
    u.searchParams.set('v', id);
    if (start) {
        u.searchParams.set('t', `${Math.floor(start)}s`);
    }
    return u.toString();
}
/** Hosts the card may navigate to while showing a watch page (YouTube + consent/sign-in). */
function isWatchModeHost(url) {
    try {
        const u = new URL(url);
        return u.protocol === 'https:' && /(^|\.)(youtube\.com|google\.com)$/.test(u.hostname);
    }
    catch {
        return false;
    }
}
/** CSS to hide page scrollbars behind the player. */
exports.WATCH_PAGE_CSS = `html, body { overflow: hidden !important; background: #000 !important; }`;
/** Darkness layer over the player (it is the fullscreen element, so it must live inside it). */
function watchDimCss(darkness) {
    return `#movie_player::after { content: ""; position: absolute; inset: 0; background: #000;
    opacity: ${Math.min(0.8, Math.max(0, darkness / 100))}; pointer-events: none; z-index: 2147483646; }`;
}
/**
 * Runs in the page (main world, with a user gesture): waits for the player,
 * adds a drag/close bar inside it, then makes the player fullscreen. With the
 * window's `fullscreenable: false`, "fullscreen" fills the card, not the screen.
 */
exports.WATCH_PAGE_SCRIPT = `(() => new Promise((resolve) => {
  let tries = 0;
  const go = () => {
    const p = document.querySelector('#movie_player');
    if (!p) { if (++tries < 80) { setTimeout(go, 250); } else { resolve('no player'); } return; }
    if (!document.getElementById('vm-bar')) {
      const bar = document.createElement('div');
      bar.id = 'vm-bar';
      bar.style.cssText = 'position:absolute;top:0;left:0;right:0;height:30px;z-index:2147483647;' +
        '-webkit-app-region:drag;display:flex;justify-content:flex-end;align-items:center;gap:2px;padding:0 6px;' +
        'opacity:0;transition:opacity .15s;background:linear-gradient(rgba(0,0,0,.65),transparent)';
      const x = document.createElement('div');
      x.textContent = '\\u2715';
      x.title = 'Close';
      x.style.cssText = 'cursor:pointer;color:#fff;font:14px sans-serif;width:26px;height:26px;display:grid;' +
        'place-items:center;border-radius:6px;-webkit-app-region:no-drag';
      x.onmouseenter = () => { x.style.background = 'rgba(255,255,255,.18)'; };
      x.onmouseleave = () => { x.style.background = ''; };
      x.onclick = () => window.cardApi && window.cardApi.close();
      bar.append(x);
      p.append(bar);
      let t;
      p.addEventListener('mousemove', () => {
        bar.style.opacity = '1';
        clearTimeout(t);
        t = setTimeout(() => { bar.style.opacity = '0'; }, 2500);
      });
    }
    if (document.fullscreenElement === p) { resolve('already'); return; }
    p.requestFullscreen().then(() => resolve('ok'), (e) => resolve('fullscreen failed: ' + e));
  };
  go();
}))()`;
