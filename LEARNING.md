# LEARNING.md — Anti-Flashbang

## Transient opaque overlay curtain (v1.5 — current architecture)

The clean way to "dark while loading, real page when loaded" is an **opaque overlay you explicitly lift**, not a background color you hope the page overrides:

```css
/* curtain.css — user-origin, document_start */
html::before {
  content: ""; position: fixed; top: 0; left: 0;
  width: 100%; height: 100%;
  background-color: #1a1a1a; z-index: 2147483647;
  pointer-events: none;
}
html.anti-flashbang-lifted::before { display: none !important; }
@media print { html::before { display: none !important; } }
```
```js
// content.js — lift at DOMContentLoaded or a safety timeout, whichever first
const safety = setTimeout(lift, 3000);
const done = () => { clearTimeout(safety); requestAnimationFrame(lift); };
document.readyState === "loading"
  ? document.addEventListener("DOMContentLoaded", done, { once: true })
  : done();
function lift() { document.documentElement.classList.add("anti-flashbang-lifted"); }
```

Why this beats the old "paint html bg dark and let author CSS cede" model:
- **No dark-on-dark text.** The overlay hides the page entirely during load — you can't see text rendered against it, so light-themed sites don't go invisible. (This killed the kinetic + filter-invert workarounds completely.)
- **CSP-proof.** It's user-origin declarative CSS plus a `classList.add` — neither is governed by `style-src`. A page-DOM `<style>` injection WAS blocked by strict CSP (the original v1.0 failure); an `::before` in user-origin CSS + a className write are not.
- **Deterministic teardown.** The curtain lifts because we *add a class*, not because we *hope author CSS arrives and overrides us*. On pages that never set their own background, the old model stayed dark forever (the v1.0–v1.4 "permanent darkening" bug). Explicit lift can't have that failure.
- **Safety timeout + `pointer-events:none`** guarantee a stuck curtain never traps the user — the two independent escape hatches matter because `window.load` can never fire on broken pages.

`requestAnimationFrame(lift)` (vs bare `lift()`) avoids a 1-frame flash by aligning the class add to a paint boundary.

Trade-off baked into the model: it only covers the **load phase**. A loaded white page is white once lifted. Transient curtain ≠ dark mode — don't confuse the two (we did, for four versions).

## User-origin CSS via `content_scripts.css`

In Firefox, CSS files declared in a manifest `content_scripts[].css` array are injected at **user-stylesheet origin** by the browser, not as page DOM nodes. Two consequences:

1. **Bypasses page CSP.** Strict sites with `style-src 'self'` (banks, GitHub) cannot block them — they're not page-level styles.
2. **Naturally cedes to author CSS.** Without `!important`, the cascade order is `UA normal < User normal < Author normal`. The author always wins once their stylesheet arrives.

This pattern lets you "pre-paint" a page-load color without ever needing to remove the style. Just write user-origin rules without `!important` and let the cascade do its job.

## Don't use `!important` if you want the author to override later

Old approach (JS-injected `<style>` with `!important`) required a removal listener on `window.load` because `!important` won't cede. Switching to user-origin + no `!important` deletes the removal logic entirely. Less code, fewer race conditions, fewer edge cases.

## `body { background-color: inherit }`

To kill the white flash you have to paint `<html>` dark AND keep `<body>` from snapping back to white when it parses. The `body { inherit }` rule makes body adopt html's color until the real stylesheet replaces it.

## `run_at: document_start` is non-negotiable

`document_end` or `document_idle` lose the race against first paint — flash happens before the script runs. Only `document_start` is early enough.

## `all_frames: true` for iframes

Iframes flash too. Default is `false`. Set explicitly.

## `chrome.runtime.onInstalled` fires for updates too

The listener fires for `install`, `update`, `browser_update`, and `shared_module_update`. If you're seeding default state, gate on `details.reason === "install"` or you'll wipe user preferences on every update.

## `chrome.storage.local` is async — no sync read at `document_start`

There is no synchronous way to read extension storage. Any "read state then decide whether to inject" pattern has a flash window equal to one storage roundtrip. To eliminate that window entirely you need either:

- Dynamic `contentScripts.register()` from the background, where the background owns the state and registers/unregisters the script.
- A different state-storage mechanism (none exist that are both sync-readable from a content script and shared across all tabs).

## `permissions: ["<all_urls>"]` is redundant with declarative `content_scripts.matches`

For declarative content scripts, the `matches` patterns inside `content_scripts` already imply the host access. Listing `<all_urls>` again in the top-level `permissions` field doesn't grant more capability. Dynamic APIs like `contentScripts.register` or `tabs.executeScript` *do* need the explicit host permission — declarative ones don't.

## `data_collection_permissions` declaration

Mozilla's review process now expects an explicit `browser_specific_settings.gecko.data_collection_permissions` block. Declare `["none"]` if you don't collect anything — speeds up review.

## `browser.contentScripts.register()` in Firefox MV2

Firefox exposes dynamic content-script registration on the `browser.*` namespace (not `chrome.*`). It returns a Promise resolving to a `RegisteredContentScript` object with an `.unregister()` method. Unlike declarative `content_scripts` in the manifest, dynamic registration requires explicit `<all_urls>` host permission — the declarative `matches` pattern does not imply host access for this API.

To update exclusions, you must unregister the previous handle (store the return value) and call `register()` again with new patterns. There is no `update()` method. The unregister is asynchronous — two rapid storage changes can race. Guard with a sequential lock (busy-wait loop or promise chain).

## `excludeMatches` pattern format

`contentScripts.register()` accepts `excludeMatches` as an array of match patterns. Patterns look like `*://hostname/*` and `*://*.hostname/*`. The browser performs hostname-suffix matching: `*.example.com` matches `sub.example.com` and `a.b.example.com` but NOT `example.com` itself (hence you need both patterns). It does NOT match sibling subdomains at different levels — `*.github.com` does not match `raw.githubusercontent.com` because that suffix is `.githubusercontent.com` not `.github.com`.

## Dynamic registration eliminates the async-storage race (bug #2)

In v1.1, `content.js` had to read `chrome.storage.local.get("enabled")` at `document_start` to decide whether to inject the override. Storage is async, so there was a ~1-frame window where the curtain CSS (still injected via manifest) painted dark before the JS could revert it.

In v1.2, the background script owns the registration. It reads storage once at startup and on changes, then re-registers the curtain CSS with updated `excludeMatches`. The browser itself now gates injection — no content-script storage read needed. For excluded sites, the curtain is simply never injected. No race.

## Content script should not revert-on-startup when registration ownership is in background

When the background script owns content script registration (dynamic `register()`/`unregister()`), the content script should NOT decide on initial injection state at startup. At startup, the background has already made the correct decision — the curtain is either there or it isn't. The content script only needs to react to `onChanged` storage events, compensating for registration state changes that happen while the tab is open (which the loaded tab can't pick up from registration changes).

Applying override at startup on excluded sites is a double-negative: the curtain was never injected (correctly excluded), and the override then reverts non-existent curtain backgrounds over the page's own author CSS.

## Validate all user-input-derived values before they hit shared state

The popup reads `tabs[0].url.hostname` to populate the per-site toggle. Pages without a hostname (file://, about:blank, moz-extension://, etc.) produce an empty string. Pushing `""` into a storage array shared with `background.js`'s `computeExcludePatterns()` generates invalid match patterns (`*:///*`, `*://*./*`) that cause `contentScripts.register()` to throw silently, breaking curtain injection globally. Two-level guard: disable the UI element when the input is invalid, AND validate in the mutation handler as a belt-and-suspenders.

## `chrome.*` vs `browser.*` namespace mixing

Firefox supports both. `browser.*` uses Promises; `chrome.*` uses callbacks (but also returns Promises in Firefox when no callback is passed). Mixing is fine — use `browser.*` where the API is Firefox-only (e.g. `contentScripts.register()`), and `chrome.*` for cross-browser APIs (storage, runtime, tabs).

## MV2 vs MV3 for Firefox

**Firefox still ships MV2 long-term and has no announced removal date. For a one-line background listener, MV2 with `background.scripts` is simpler than MV3's service-worker model. Migrate only when forced.

## `browser.contentScripts.register()` has weaker first-paint timing than declarative `content_scripts.css`

Dynamic registration (`browser.contentScripts.register()`) injects CSS through a runtime code path, even with `runAt: "document_start"`. Firefox treats it as "best-effort document_start" — the CSS lands microseconds-to-milliseconds after the browser begins painting, especially on cached or fast-rendering pages. The result: a 1-2 frame flash of UA-default before the dynamic CSS catches up.

Declarative `content_scripts.css` in the manifest is wired into the navigation pipeline at extension-load time. On every navigation the CSS is injected synchronously before first paint — no race, no flash.

Rule: for CSS that must hit first paint on every navigation, use declarative. Use dynamic `contentScripts.register()` only for CSS you can afford to be slightly late on — like an override layer for a small allowlist of excluded sites.

## Override-as-allowlist beats curtain-as-blocklist

When implementing "do nothing on these sites": don't make the base CSS conditional (unregister/register with excludes). Instead, keep the base CSS declarative and always-on, then register an inverse-of-base CSS (an override) targeting only the allowlist of excluded sites. Same user-facing effect — excluded sites lose the base CSS behavior — but the base stays declarative and first-paint-reliable on normal sites. The brief timing gap only affects excluded sites (a small, user-opted-in set).

## Architectural ceiling: light-themed SPAs (Gmail, Maps, Docs) can't be both flash-free and readable

Two levers, can't pull both:

- **No `!important`** (current): author CSS wins → Gmail's `html{background:#fff}` arrives before our user-origin curtain in some early-author paths → flash on slow tabs (Auto Discard reactivation, throttled networks). But UI is readable because the curtain naturally cedes.
- **`!important` user-origin** (theoretical): we beat author CSS → no flash → but light-themed SPAs assume white html/body and have transparent inner shells. Dark bleeds through, dark-on-dark text becomes unreadable.

No middle ground exists without per-element CSS knowledge of every SPA's internal structure. The honest answer for users hitting this: enable the SPA's native dark mode (Gmail Settings → Themes → Dark, Maps menu → Theme → Dark). Then the SPA's own dark UI matches our curtain — no flash, no bleed.

Per-site exclusion is the user-facing escape hatch for SPAs that don't have a dark mode option. Document it as a trade-off, not a bug.

**Update (v1.3):** the kinetic curtain pattern (below) breaks this ceiling for opted-in sites by combining `!important` (wins cascade) with auto-removal at `window.load` (lets SPA's light UI render correctly after load). Trade-off shifts from "flash vs broken" to "visible dark during load vs flash" — user picks per-site.

## Kinetic curtain pattern: !important + window.load removal

When a site inlines its background CSS in the initial HTML response, the user-origin declarative curtain loses the cascade (`user normal < author normal`) and the user sees the inline color (usually white) at first paint. The kinetic curtain pattern wins:

1. **At document_start:** inject author-origin `<style>` with `!important` background rules. Author `!important` beats author normal (the inline rule) → curtain wins.
2. **At window.load + delay:** remove the `<style>` element. Cascade resumes normal → SPA's own author CSS paints under us → light UI renders correctly.

Trade-off: dark curtain visible for the full page-load duration on opted-in sites. Mitigated by making it opt-in per-site (`forcedSites` list) so default UX is unchanged.

Limitations:
- CSP-strict sites block JS `<style>` injection → kinetic doesn't apply. Falls back to declarative curtain. Acceptable because CSP-strict sites tend to NOT be the inline-CSS offenders.
- `window.load` semantics on SPAs are fuzzy — fires after shell resources, not after streaming content. The +200ms delay buffers some of this; not perfect for sites that stream past load.

## Unconditional injection + conditional removal eliminates async-storage races

When a content script needs to decide "inject X or not" based on async-read storage, the naive pattern is:

```js
storage.get(key, (data) => {
  if (shouldInject(data)) injectX();
});
```

This has a flash window equal to one storage roundtrip — exactly the bug v1.2.1 was the second attempt at solving.

The race-free pattern:

```js
injectX();  // synchronous, at document_start
storage.get(key, (data) => {
  if (!shouldInject(data)) removeX();
});
```

The brief over-application during the read window is invisible on fast loads and harmless on the others. This is the pattern v1.3's kinetic curtain uses.

## Author-origin !important beats inline author normal

Same-origin cascade math: `!important` always wins over normal at the same origin. This is why JS `<style>` injection with `!important` can defeat sites that inline their backgrounds in the initial HTML response — even though user-origin curtains can't (user normal loses to author normal).

This is asymmetric: user `!important` would beat ALL author rules including author `!important`, but is harder to do from a content script (you'd need user-origin CSS injection, which is the declarative path — and declarative path has no removal mechanism for kinetic-style behavior). Author `!important` is the right tool for "win during load, lose after load."

## CSS Filter+ trick: invert lightness, preserve hue

`filter: invert(1) hue-rotate(180deg)` chained together inverts LIGHTNESS while PRESERVING HUE. This is Dark Reader's "Filter+" mode and the canonical lightweight dark-mode trick.

**Why it works:**
- `invert(1)` flips RGB channels (255-r, 255-g, 255-b). This changes both lightness AND hue (each color goes to its RGB complement).
- `hue-rotate(180deg)` rotates hue 180° in HSL space.
- For a chromatic color: invert moves hue to its complement, hue-rotate(180) moves it back. Lightness changes are preserved.
- For grayscale: hue-rotate is a no-op, only invert applies. Lightness is fully flipped.

Net: light-themed pages become dark, dark text becomes light, brand colors stay correct color (just possibly brighter/darker). Doesn't require per-element analysis (the heavy thing Dark Reader does in its "Dynamic" mode).

**Implementation gotcha:** if you set `background-color: #1a1a1a` and then apply the filter to its parent stacking context, the filter inverts it to LIGHT. To get a dark bg post-filter, set the bg to `#e5e5e5` (the light version of your intended dark) so the filter inverts it to `#1a1a1a`.

**Trade-offs:**
- `filter` on html creates a new stacking context — `position:fixed` becomes relative to html instead of viewport.
- Images need counter-filter (`img{filter:invert(1) hue-rotate(180deg)}`) so they double-invert back to normal.
- SVG icons (especially monochrome) get inverted — may look wrong.

## Two-tier kinetic curtain: race protection vs. visible side effects

When the visible kinetic effect would be too disruptive for the brief storage-read window (e.g., CSS filter that inverts images), split into two tiers:

1. **Race-protection tier** (synchronous, visually neutral) — wins the cascade during storage read, doesn't cause side effects if removed immediately on non-target sites.
2. **Full-effect tier** (applied via atomic textContent replacement after storage confirms target) — only on opted-in sites, applies the full visual effect.

The atomic textContent replacement is key: setting `style.textContent = newCSS` updates the CSS in a single paint cycle, so the user doesn't see a flash between tier 1 and tier 2. This pattern lets you have BOTH race protection AND opt-in advanced effects without choosing between them.

## Mutex via UI + handler: belt and suspenders

When two storage lists are conceptually exclusive (a site is in disabled XOR forced, never both):

1. **UI level:** disable the opposing checkbox when one is checked. Prevents the user from triggering the conflict in the first place.
2. **Handler level:** when toggling list A to include a host, explicitly filter that host out of list B in the same `storage.set` call. Defends against storage corruption, manual editing, or future code paths that don't go through the UI.

Both layers needed. UI alone leaves storage open to corruption; handler alone leaves the UI showing conflicting state.
