# BRAIN.md — Anti-Flashbang

## Current state

**v1.5 — Transient Opaque Curtain.** Complete re-architecture after user clarified intent: "act like a curtain — dark while loading, real page when loaded. that's it." The whole permanent-dark-paint model (v1.0–v1.4) was the wrong shape; it darkened article backgrounds *indefinitely*, which is the bug the user reported.

**v1.2.1 shipped to AMO**: https://addons.mozilla.org/en-US/firefox/addon/anti-flashbang/
**v1.3 / v1.4 — local only, never submitted. Superseded by v1.5.**
**v1.5 — built, validated, packed (`anti-flashbang.xpi`, 11 files, 19087 bytes), and manually verified working in Firefox (2026-06-02). Articles no longer stay dark — curtain lifts on load. Ready for AMO submit.**

### How v1.5 works (much simpler than everything before)
- `curtain.css` (declarative, user-origin): an **opaque `html::before` overlay** (`#1a1a1a`, `position:fixed`, full viewport, `z-index:2147483647`, `pointer-events:none`) covers the entire page at first paint. Because it's an opaque cover (not a background-color), there is **no dark-on-dark text** — you see solid dark, period. A `.anti-flashbang-lifted` class on `<html>` hides it (`display:none!important`). `@media print` hides it too.
- `content.js` (~50 lines): adds `.anti-flashbang-lifted` at `DOMContentLoaded`, or a `SAFETY_TIMEOUT_MS = 3000` ceiling — whichever fires first (`requestAnimationFrame` wrap to avoid a reveal flash). On disabled sites / global-off, lifts immediately. `storage.onChanged` listener lifts (one-directional) if the site gets disabled mid-load.
- `background.js` (~10 lines): install seed `{enabled, disabledSites}` + update migration (drops obsolete `forcedSites`). **No dynamic registration anymore.**
- `manifest.json`: `version 1.5`, `permissions: ["storage"]` only (dropped `<all_urls>` — declarative content_scripts don't need it), `all_frames: false` (top frame only — avoids dark boxes over slow iframes).
- `popup.*`: global "Loading curtain" toggle + per-site exclude toggle + excluded list. Force-curtain UI and all `forcedSites`/mutex logic **removed**.

Storage shape simplified back to `{ enabled, disabledSites }`.

### The accepted trade-off (recorded so we don't relitigate)
A curtain that lifts on load only covers the **loading phase**. A loaded white page is still white afterward. So v1.5 kills the blank-white-frame flash during navigation/reload (incl. Auto-Discard-reloaded Gmail) but does NOT darken an *already-loaded* light tab. Permanent protection = permanent dark = breaks light sites = the thing we removed. Can't have both. User accepted this explicitly.

### What got deleted vs v1.4
Kinetic curtain, the `filter: invert(1) hue-rotate(180deg)` Filter+ trick, `forcedSites` (storage key + popup UI + mutex), and the entire `contentScripts.register()` dynamic-registration controller in background.js. End state is simpler than any build since v1.1.

## Superseded — v1.4 (filter-based kinetic, local only)

- **Two-tier kinetic curtain.** Splits into `BG_KINETIC_CSS` (synchronous, visually neutral race-window protection) and `FILTER_KINETIC_CSS` (filter-based, applied only on forced sites). Replaces the v1.3 single-tier kinetic.
- **CSS Filter+ for readability.** `filter: invert(1) hue-rotate(180deg)` on html inverts lightness while preserving hue. Light bg becomes dark, dark text becomes light, brand colors stay correct. Counter-rotate on img/video/picture/canvas/iframe/svg.
- **`injectKinetic(css)` accepts a CSS argument** and either creates the style element or atomically replaces its textContent. Lets us upgrade from bg-only to filter without removing+re-adding the element (which would cause a paint blink).
- Solves the v1.3 dark-on-dark text issue on Skilljar/Gmail-class light-themed sites.

### v1.4 audit fix (caught in self-audit)

- Original v1.4 plan was single-tier (always inject filter kinetic). Self-audit caught that this would briefly apply the filter to non-forced sites during the storage-read window — inverting images, shifting stacking context, etc. Fixed by splitting into two-tier model.
- Filter math doc was wrong (said "brand colors hue-rotated"). Actual behavior is lightness inverted, hue preserved. Corrected in PLAN_v2.md and audit.html.

## New in v1.3 (carried into v1.4)

- **Kinetic curtain mechanism.** Author-origin `!important` `<style>` injected by `content.js` at document_start. Beats inline author CSS.
- **`forcedSites` storage key.** Per-site opt-in list managed via popup.
- **Mutex between disabled and forced.** A site can be one or the other, never both. Enforced at UI (grayed checkbox) and handler level (toggle clears the opposing list).
- **Unconditional inject + conditional remove pattern.** Kinetic injected synchronously at document_start before any storage read — eliminates async-storage race for the kinetic layer.

### v1.3 audit fix (carried into v1.4)

- `content.js` onChanged listener calls `removeKinetic()` in the disabled branch. Without this, a user adding the current site to `disabledSites` mid-load would leave the kinetic `!important` curtain in DOM, defeating the override.

## Bugs fixed in v1.2.1

- **Refresh flash regression:** v1.2's dynamic curtain caused a white flash on every page refresh. Fixed by restoring declarative `content_scripts.css` and using dynamic registration only for the override layer.

## Previous fixes (v1.2)

- Per-site exclusion list via popup. Match scope: hostname + subdomains.
- **#2 (deferred from v1.1):** Disabled-state flash eliminated (dynamic registration gates injection). Re-diagnosed in v1.2.1 — the elimination was at the cost of first-paint reliability.

## Previous fixes (v1.1)

- **#1** `onInstalled` reset preference on every update → gated on `reason === "install"`.
- **#3** Strict page CSP blocked `<style>` injection → moved to `content_scripts.css` (user origin, bypasses CSP).
- **#4** Redundant `<all_urls>` in `permissions` → removed (re-added in v1.2 for dynamic registration).
- **#7** Duplicate CSS string → single `curtain.css` file.

## Audit corrections (v1.2 post-plan)

- **CRITICAL:** content.js applied override on excluded sites at load time where curtain was never injected → fixed by reacting only to `onChanged`.
- **CRITICAL (residual):** override could fire on excluded pages when global toggle changed mid-session (page never had curtain) → `pageHasCurtain` flag gate. Removed in v1.2.1 (curtain always present, gate redundant).
- **HIGH:** Empty hostname pushed into disabledSites on file:///about: pages → per-site toggle disabled when hostname empty + handler guard.
- **LOW:** innerHTML hygiene → DOM construction; busy-wait → promise chain.

## Known limitations (v1.5)

- **Only the loading phase is covered.** Loaded light pages stay light; tabbing to an already-loaded light tab gets no curtain (no load event). Accepted ceiling — see trade-off note above.
- **Excluded sites show ~1 frame** of curtain before async `storage.local` resolves and `content.js` lifts. Only affects sites the user explicitly opted out of. Acceptable.
- **Curtain lifts at `DOMContentLoaded`**, so late-loading images may pop in after the reveal. Expected (structure-ready timing, not full load).
- **`html::before` fixed overlay** won't fill the viewport if a page puts `transform`/`filter`/`perspective` on `<html>` itself (changes the fixed containing block). Rare. Overlay then sizes to html's box.
- **CSP-strict sites are fine** now — the curtain is user-origin declarative CSS + a className write, neither blocked by `style-src`. (This was the v1.0–v1.4 kinetic ceiling; the opaque-overlay approach sidesteps it entirely.)

## Next (if/when picked back up)

- Submit v1.5 to AMO once manual Firefox test passes.
- MV3 migration: `background.scripts` → `background.service_worker`.
- Configurable curtain color (default `#1a1a1a`) + configurable `SAFETY_TIMEOUT_MS`.
- Optional: lift on first-contentful-paint instead of DOMContentLoaded (snappier reveal).
- Replace committed `.xpi` with CI-built release artifact.
- Optional Playwright test harness for automated first-paint/lift assertions (deferred — Simplicity First on a tiny extension).

## Blockers

None.
