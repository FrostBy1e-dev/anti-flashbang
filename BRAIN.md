# BRAIN.md — Anti-Flashbang

## Current state

**v2.0 — Transient Opaque Curtain + review response.** Built on branch `v2-review-response`.

**AMO live version: 1.2.1** (published 2026-05-22) — still the permanent-dark-paint model.
**v1.5** (the fix) was verified 2026-06-02 and then sat uncommitted for ~2 months. Committed to
`main` as `bbf30d0` on 2026-07-31. **v2.0 supersedes it — v1.5 was never submitted.**

### Why v2.0 exists

A 4-star AMO review (2026-07-26) complained about *"a lot of sites that need the default background
to be white."* That is exactly the v1.0–v1.4 permanent-darkening bug, already fixed in v1.5 but
unshipped. The review also asked for opt-in mode and an on/off toggle on the icon.

v2.0 = the unshipped fix + the icon controls + a migration path for users whose exclusion lists were
built to work around the old bug.

### How the curtain works (unchanged from v1.5)

- `curtain.css` (declarative, user-origin): opaque `html::before` overlay (`#1a1a1a`,
  `position:fixed`, full viewport, `z-index:2147483647`, `pointer-events:none`) covers the page at
  first paint. Opaque cover, not a background-color — so there is **no dark-on-dark text**.
  `.anti-flashbang-lifted` on `<html>` hides it. `@media print` hides it too.
- `content.js`: lifts at `DOMContentLoaded` or `SAFETY_TIMEOUT_MS = 3000`, whichever first
  (`requestAnimationFrame` wrapped). Lifts immediately on disabled sites / global-off.
  `storage.onChanged` lifts one-directionally if the site is disabled mid-load.
- `manifest.json`: MV2, `all_frames: false` (top frame only — avoids dark boxes over slow iframes).
- Storage shape: `{ enabled, disabledSites, showV2Notice }`.

### New in v2.0

- **Safety timer armed at `document_start`**, before the storage read — was previously armed inside
  the storage callback, so the 3s ceiling was really 3s + a roundtrip, and a dropped callback
  (extension reload mid-load) meant no timer at all. See FAILURES.
- **Per-tab toolbar badge.** Icon shows `OFF` where the curtain isn't active. Content script reports
  `{host, active}` via `runtime.sendMessage`; background badges by `sender.tab.id`.
  **No `tabs` permission** — that would trigger a scary permission prompt for every existing user.
- **Right-click icon → toggle this site.** `browser.menus` with `contexts: ["browser_action"]`,
  retitled per-tab via `onShown` + `refresh()`. Costs the `menus` permission.
- **Upgrade notice.** `onInstalled` with `previousVersion` major < 2 and a non-empty
  `disabledSites` sets `showV2Notice`. Popup renders a banner with **Clear list** / **Keep it**.
  Never clears automatically.
- **Silent-no-op controls fixed.** Popup per-site checkbox and the new menu entry now compute
  `{on, usable, note}` and render *why* they're disabled instead of snapping back.
- **`audit.html` is context-aware** (web page vs extension page) and no longer reports a false FAIL
  for the half it can't test. Dropped from the shipped XPI.

### Permissions

`["storage", "menus"]`. No `<all_urls>`, no `tabs`.

### The accepted trade-off (recorded so we don't relitigate)

A curtain that lifts on load only covers the **loading phase**. A loaded white page is still white
afterward. v2.0 kills the blank-white-frame flash during navigation/reload but does NOT darken an
*already-loaded* light tab. Permanent protection = permanent dark = breaks light sites = the thing
we removed. User accepted this explicitly.

### Deferred (decided 2026-07-31, not dropped)

**Opt-in / allowlist mode** — the review asked for it, but v2.0 removes the pain that motivated it
(there are no longer "sites that need white" to exclude). Re-measure demand after 2.0 ships. If
built: a single `mode` key selecting which list is consulted — **not** two live lists with a mutex.
That was `forcedSites`, deleted in v1.5 for good reason.

## Known limitations (v2.0)

- **Only the loading phase is covered.** Loaded light pages stay light; tabbing to an already-loaded
  light tab gets no curtain (no load event). Accepted ceiling.
- **Excluded sites show ~1 frame** of curtain before async `storage.local` resolves. Only affects
  sites the user explicitly opted out of.
- **Curtain lifts at `DOMContentLoaded`**, so late-loading images may pop in after the reveal.
- **`html::before` fixed overlay** won't fill the viewport if a page puts `transform`/`filter`/
  `perspective` on `<html>` itself (changes the fixed containing block). Rare.
- **Subdomains covered by a parent exclusion can't be individually re-enabled** — the UI now says so
  instead of failing silently. Fixing it properly needs an override list; deliberately not built.

## Next

1. **Manual Firefox verification of v2.0** — checklist in `audit.html`. Not yet run.
2. **Submit to AMO.** Package is `anti-flashbang.xpi`, lints clean (0/0/0).
3. Reply to the AMO review once 2.0 is live.
4. Merge `v2-review-response` → `main`.

Later / unscheduled:

- MV3 migration: `background.scripts` → `background.service_worker`.
- Configurable curtain color + `SAFETY_TIMEOUT_MS`.
- Lift on first-contentful-paint instead of `DOMContentLoaded` (snappier reveal).
- Replace committed `.xpi` with a CI-built release artifact.

## Blockers

None. Waiting on manual verification before submit.

## History (compressed)

- **v1.5** — rebuilt as transient opaque overlay. Deleted kinetic curtain, filter-invert,
  `forcedSites`, and dynamic registration. Verified 2026-06-02, never submitted.
- **v1.4** — two-tier kinetic + `filter: invert(1) hue-rotate(180deg)` on forced sites. Local only.
- **v1.3** — kinetic curtain (author-origin `!important`, removed at load) + `forcedSites`. Local only.
- **v1.2.1** — restored declarative curtain after v1.2's dynamic registration caused a white flash on
  every refresh. **This is what's on AMO.**
- **v1.2** — per-site exclusion via dynamic `contentScripts.register()`.
- **v1.1** — user-origin CSS injection; fixed bugs #1, #3, #4, #7.
- **v1.0** — initial. JS-injected `<style>`, blocked by strict CSP.

Full failure detail in FAILURES.md; technique notes in LEARNING.md.
