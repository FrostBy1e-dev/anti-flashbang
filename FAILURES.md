# FAILURES.md — Anti-Flashbang

## v1.0 — `chrome.runtime.onInstalled` reset preference on every update

`background.js` called `chrome.storage.local.set({ enabled: true })` from within `onInstalled` without checking `details.reason`. The listener fires for `install`, `update`, `browser_update`, and `shared_module_update` — so every auto-update or reinstall silently flipped a disabled toggle back to enabled. Fixed in v1.1 by gating on `details.reason === "install"`.

## v1.0 — JS-injected `<style>` blocked by strict page CSP

The original curtain was a `<style>` element built in `content.js` and appended to the page DOM. On sites with `Content-Security-Policy: style-src 'self'` (or stricter), the browser blocked the inline style and the page rendered with the full white flash — defeating the extension's only purpose. Fixed in v1.1 by moving the curtain to `curtain.css` declared in `content_scripts.css`, which Firefox injects at user-stylesheet origin and is not subject to page CSP.

## v1.0 — `!important` curtain required manual removal at `window.load`

Because the original curtain used `!important`, it couldn't be overridden by author CSS — so a `load` listener was needed to DOM-remove the style on every page. That introduced race conditions (multiple listeners on rapid toggle, removal-before-load on slow storage reads). Fixed in v1.1 by switching to user-origin CSS without `!important`; the cascade does the removal naturally when author CSS arrives.
