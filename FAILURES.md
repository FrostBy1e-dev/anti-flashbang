# FAILURES.md — Anti-Flashbang

## PROCESS — verified fix sat unshipped for two months while the bug stayed live

The worst failure in this project isn't code. v1.5 fixed the permanent-darkening bug, was packed,
and was manually verified in Firefox on 2026-06-02. It was then left **uncommitted in a dirty
working tree** and never submitted. AMO stayed on v1.2.1 (published 2026-05-22).

On 2026-07-26 a user left a 4-star review whose only complaint — *"a lot of sites that need the
default background to be white"* — was precisely the bug that had been fixed and sitting on disk for
seven weeks. They also had to build an exclusion list to work around it, which the v2.0 migration
now has to clean up after.

Two compounding mistakes: (1) work considered "done" at the point of local verification rather than
at the point of release, and (2) four versions of work surviving only as unstaged changes, one
`git checkout .` from total loss.

Rule: **"verified" is not "shipped."** A fix that users can't install has not fixed anything. Commit
at verification time, and treat the release step as part of the task, not as follow-up.

## v1.5 — safety timeout armed inside the async callback it was meant to protect

`content.js` called `scheduleLift()` — which set the `SAFETY_TIMEOUT_MS` timer — from *inside* the
`chrome.storage.local.get` callback. So the advertised 3-second ceiling was actually 3 seconds plus
a storage roundtrip, and more seriously: if the callback never fired (an extension reload or update
mid-load invalidates the content script's context and drops pending callbacks), no timer was ever
armed and the opaque curtain could stay up over the page.

The failsafe was installed by the code path it existed to protect. Fixed in v2.0 by arming the timer
synchronously at `document_start` before any async call, with `lift()` clearing it.

## v1.5 — popup checkbox was a silent no-op for subdomains excluded via a parent

With `disabledSites = ["example.com"]` on `sub.example.com`, `isHostMatched` suffix-matched, so the
"Enable on this site" checkbox rendered unchecked. Clicking it ran
`disabled.filter(h => h !== "sub.example.com")` against a list containing only `"example.com"` — no
change, `storage.set` still fired `onChanged`, `refreshPopup()` re-rendered, and the checkbox snapped
back. No error, no explanation, control simply refused to stay clicked.

Fixed in v2.0 by computing an explicit `{ on, usable, note }` state: the control is disabled and
renders *why* ("Excluded via example.com. Remove that entry below to re-enable this subdomain.").

The same defect was then written fresh into the new v2.0 icon context menu — "Enable on this site"
would have done nothing while the extension was globally off — and was caught during implementation
before it shipped. Same shape, same fix.

## v1.5 — TOOLS.md repack command omitted `curtain.css`

The documented `zip` command in TOOLS.md listed `manifest.json content.js background.js popup.html
popup.js audit.html icons/` — no `curtain.css`. Following it produces an XPI that installs fine,
throws no errors, and does absolutely nothing, because the curtain *is* that file. The README's
command was correct and the committed `.xpi` was correct, so it survived unnoticed. Fixed in v2.0,
with the "must include curtain.css" reason written next to it.

## v1.0 — `chrome.runtime.onInstalled` reset preference on every update

`background.js` called `chrome.storage.local.set({ enabled: true })` from within `onInstalled` without checking `details.reason`. The listener fires for `install`, `update`, `browser_update`, and `shared_module_update` — so every auto-update or reinstall silently flipped a disabled toggle back to enabled. Fixed in v1.1 by gating on `details.reason === "install"`.

## v1.0 — JS-injected `<style>` blocked by strict page CSP

The original curtain was a `<style>` element built in `content.js` and appended to the page DOM. On sites with `Content-Security-Policy: style-src 'self'` (or stricter), the browser blocked the inline style and the page rendered with the full white flash — defeating the extension's only purpose. Fixed in v1.1 by moving the curtain to `curtain.css` declared in `content_scripts.css`, which Firefox injects at user-stylesheet origin and is not subject to page CSP.

## v1.0 — `!important` curtain required manual removal at `window.load`

Because the original curtain used `!important`, it couldn't be overridden by author CSS — so a `load` listener was needed to DOM-remove the style on every page. That introduced race conditions (multiple listeners on rapid toggle, removal-before-load on slow storage reads). Fixed in v1.1 by switching to user-origin CSS without `!important`; the cascade does the removal naturally when author CSS arrives.

## v1.2 — content.js applied override at startup on excluded sites, breaking author CSS

In the initial v1.2 implementation, `content.js` read storage at startup and applied the `revert!important` override whenever `enabled === false` OR `isHostDisabled(hostname, disabledSites)` was true. The `isHostDisabled` path was meant to handle tabs already open when storage changed, but it also fired on fresh navigations to excluded sites — where the curtain was never injected (background skips it via `excludeMatches`). On those pages, the `revert!important` override had nothing to revert, so it applied `revert` at author-!important origin over the page's own author CSS, blowing away intentional backgrounds. Fixed by removing the startup storage read entirely — content.js now only reacts to `chrome.storage.onChanged`, never to initial state. At startup, background.js has already made the correct injection decision.

## v1.2 — empty hostname pushed into disabledSites via popup, poisoning registration

On pages with no parseable hostname (file://, about:debugging, moz-extension://), `new URL(tabs[0].url).hostname` returned `""`. The popup allowed toggling the per-site checkbox off, which pushed `""` into `disabledSites`. Background then computed `*:///*` and `*://*./*` as exclude patterns — invalid match patterns that caused `contentScripts.register()` to throw, silently breaking curtain injection on ALL sites. Fixed by disabling the per-site toggle when `hostname === ""` (belt) and adding a `hostname === ""` early-return guard in the toggle change handler (suspenders).

## v1.3 — kinetic curtain caused dark-on-dark unreadable text on light-themed forced sites

v1.3 introduced the kinetic curtain as a JS-injected author-origin `!important` `<style>` element that painted html/body backgrounds dark during page load, removed at `window.load + 200ms`. On opt-in `forcedSites`, this prevented the white flash that v1.2.1 couldn't beat (sites that inline their backgrounds in the initial HTML response).

The flaw: light-themed sites like Skilljar paint dark text expecting white backgrounds. Once the kinetic curtain made the background dark, the page's own dark text became dark-on-dark, invisible during the entire load phase. User reported this immediately on `www.skilljar.com`. The kinetic was technically working (no white flash) but the readability cost made it unusable.

Fixed in v1.4 by replacing the bg-only kinetic with a filter-based kinetic on forced sites: `filter: invert(1) hue-rotate(180deg)` on html (with counter-rotate on media). This inverts lightness while preserving hue — light bg becomes dark, dark text becomes light, brand colors stay correct. Two-tier architecture keeps the bg-only kinetic for the brief synchronous race-protection window on non-forced sites.

## v1.0–v1.4 — wrong product shape: permanent dark paint instead of a transient curtain

Every build from v1.0 through v1.4 treated the curtain as a *persistent* dark background (`html { background-color: #1a1a1a }` + `body { background-color: inherit }`, user-origin, no `!important`), relying on author CSS to override it via cascade. The whole architecture (kinetic curtain, filter trick, forcedSites, dynamic registration) was scaffolding bolted onto that base to paper over its failure modes (dark-on-dark text, inline-CSS SPAs, CSP).

The user's actual intent was a *transient* curtain: dark while loading, then reveal the real page. On sites that never set their own html/body background (many article pages), the permanent paint never ceded — the background stayed dark **indefinitely**, which the user reported as the bug ("it darkens the web articles' background indefinitely"). All the v1.1–v1.4 complexity was effort spent in the wrong direction because the core model was wrong.

Fixed in v1.5 by rebuilding as a transient opaque overlay (`html::before`, full-viewport, top z-index) that is explicitly *lifted* at `DOMContentLoaded` via a className. No reliance on author CSS to undo anything; nothing persists. Lesson: when a feature needs escalating workarounds (kinetic → filter → forced lists) to survive, stop and re-derive the core model from the user's actual intent. The simpler model (opaque cover + explicit lift) deleted ~80% of the code and removed every workaround at once.

## v1.4 (caught in self-audit before ship) — single-tier filter kinetic would have inverted non-forced sites

Initial v1.4 plan was to swap the kinetic CSS constant from bg-only to filter-based. Self-audit caught that this meant filter:invert would briefly apply to ALL page loads during the ~5-50ms storage-read window, even on non-forced sites — visually inverting images, shifting stacking context, briefly flipping the colors of every page the user navigated to. Fixed before ship by splitting into two-tier kinetic (BG_KINETIC for race window, FILTER_KINETIC only on confirmed forced sites). Filter math doc also corrected — original doc said "brand colors hue-rotated"; actual behavior is lightness inverted while hue preserved.

## v1.2 — dynamic curtain registration caused white flash on every page refresh

v1.2 moved the curtain CSS from declarative `content_scripts.css` (manifest) to dynamic `browser.contentScripts.register()` with `excludeMatches` to implement per-site exclusion. While this eliminated the async-storage race for excluded sites, it introduced a worse regression: the dynamic injection path is slower than declarative. Firefox treats runtime-registered content scripts as "best-effort document_start" — the CSS lands microseconds-to-milliseconds late on cached/fast page loads, letting the UA-default white background paint for 1-2 frames. Every normal-site refresh flashed white.

Fixed in v1.2.1 by restoring the hybrid architecture: declarative curtain (reliable first-paint) + dynamic override CSS targeting excluded sites only (the override is allowed to be a frame late — it only affects sites the user explicitly opted out of).
