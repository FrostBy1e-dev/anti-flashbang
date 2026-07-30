# LEARNING.md — Anti-Flashbang

Live techniques first. Superseded approaches are compressed at the bottom — kept for the
transferable insight, not as guidance for this codebase.

---

# Current architecture (v1.5 / v2.0)

## Transient opaque overlay curtain

The clean way to "dark while loading, real page when loaded" is an **opaque overlay you explicitly
lift**, not a background color you hope the page overrides:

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

Why this beats the old "paint html bg dark and let author CSS cede" model:

- **No dark-on-dark text.** The overlay hides the page entirely during load, so light-themed sites
  don't go invisible. This killed the kinetic + filter-invert workarounds outright.
- **CSP-proof.** User-origin declarative CSS plus a `classList.add` — neither is governed by
  `style-src`. A page-DOM `<style>` injection *was* blocked by strict CSP (the original v1.0 bug).
- **Deterministic teardown.** The curtain lifts because we *add a class*, not because we *hope*
  author CSS arrives to override us. Pages that never set their own background used to stay dark
  forever; explicit lift cannot have that failure.
- **Two independent escape hatches.** `pointer-events: none` (a stuck curtain can't trap clicks)
  and a safety timeout (`window.load` may never fire on broken pages).

`requestAnimationFrame(lift)` rather than a bare `lift()` aligns the class add to a paint boundary
and avoids a 1-frame flash.

**Trade-off baked into the model:** it only covers the load phase. A loaded white page is white once
lifted. Transient curtain ≠ dark mode — don't confuse the two (we did, for four versions).

## Arm safety timers *before* the async work they protect

Original v1.5 called `scheduleLift()` (which set the timeout) **inside** the `storage.local.get`
callback. Two consequences, both bad:

1. The "3 second ceiling" was really 3s **plus** a storage roundtrip.
2. If the callback never ran — an extension reload/update mid-load invalidates the content script's
   context and drops pending callbacks — nothing was ever scheduled and the curtain could stay up.

Fix is one line moved: arm `setTimeout(lift, SAFETY_TIMEOUT_MS)` synchronously at `document_start`,
before any async call, and have `lift()` clear it. **General rule:** a failsafe that is installed by
the code path it's meant to protect is not a failsafe.

## Per-tab toolbar badge without the `tabs` permission

To badge the toolbar icon per-tab you need to know what the tab is — the obvious route is the `tabs`
permission, which triggers a **new-permission prompt for every existing user on update** and reads
as "can see your browsing history". Unnecessary cost.

Instead: the content script already knows its own `location.hostname` and its own state. Have it
`runtime.sendMessage` that to the background, which reads `sender.tab.id` and calls
`browserAction.setBadgeText({ tabId, text })`. `sender.tab` is populated for content-script senders
**without** any host or `tabs` permission. Clean up on `tabs.onRemoved` (also permission-free).

Corollary: tabs with no content script (`about:`, extension pages, the PDF viewer) never report, so
they get no badge — which correctly reads as "not applicable here".

## A disabled control must say *why*

Two separate bugs in this project were the same shape: a UI control that looked live but was a
silent no-op that snapped back.

- Popup: on `sub.example.com` when `example.com` is excluded, `isHostMatched` renders the checkbox
  unchecked, but the handler filters `sub.example.com` out of a list that only contains
  `example.com` → no change → re-render flips it back. User sees a checkbox that won't stay clicked.
- Icon context menu: "Enable on this site" while the extension is globally off does nothing.

Fix pattern: compute a single `{ on, usable, note }` state object, disable the control when
`!usable`, and **render the reason** ("Excluded via example.com. Remove that entry below."). Then
re-validate in the change handler, since state can move between render and click. Cheaper than the
support burden of a control that lies.

## Behavior-change releases must reckon with workaround settings

v2.0 stopped darkening loaded pages. But users on v1.2.1 had built exclusion lists *specifically to
work around* the permanent darkening — and post-upgrade those entries are worse than useless: an
excluded site lifts the curtain immediately, so it **restores the white flash** on exactly the sites
the user visits most. They'd upgrade and conclude nothing improved.

Handling: `onInstalled` with `details.previousVersion` gates a one-time notice
(`showV2Notice`) when the previous major is < 2 **and** the list is non-empty. The popup renders a
banner offering "Clear list" / "Keep it". Never clear it automatically — it's user data, and the
notice costs nothing when it's wrong.

Generalizes to: *when you fix a bug, find the settings users created to survive it.*

## `all_frames: false` — deliberate, and the reverse of the old advice

Earlier versions set `all_frames: true` reasoning that "iframes flash too". With an **opaque**
curtain that's actively wrong: each iframe gets its own overlay, and slow ad/embed frames become
persistent dark boxes over an already-revealed page. Top frame only. The old advice applied to a
background-color curtain, which is invisible when it's redundant; an opaque overlay is not.

## User-origin CSS via `content_scripts.css`

CSS files declared in a manifest `content_scripts[].css` array are injected by Firefox at
**user-stylesheet origin**, not as page DOM nodes:

1. **Bypasses page CSP.** Sites with `style-src 'self'` cannot block them.
2. **Cascade order is `UA normal < User normal < Author normal`.** Without `!important` the author
   always wins once their stylesheet arrives.

Note the deliberate exception in the current design: the *lift* rule uses `!important`
(`html.anti-flashbang-lifted::before { display: none !important }`) because hiding the curtain must
never lose a cascade fight. The curtain itself doesn't need it — it's an overlay, not a color the
page has to beat.

## `run_at: document_start` is non-negotiable

`document_end` / `document_idle` lose the race against first paint. Only `document_start` is early
enough.

## `chrome.runtime.onInstalled` fires for updates too

Fires for `install`, `update`, `browser_update`, and `shared_module_update`. Gate default-state
seeding on `details.reason === "install"` or every auto-update wipes user preferences.
`details.previousVersion` is available on the `update` branch — useful for version-gated migrations.

## `chrome.storage.local` is async — there is no sync read at `document_start`

Any "read state, then decide whether to act" pattern has a window equal to one storage roundtrip.
For this extension that window is ~1 frame of curtain on *excluded* sites only, which is acceptable
(they opted out; the cost lands on them, not the default path). Eliminating it entirely requires
dynamic registration from the background — which we tried, and which cost more than it saved (see
superseded notes).

## Guard `storage.onChanged` on `areaName`

The listener signature is `(changes, areaName)`. Only `local` is used here, but an unguarded
listener would also fire for `sync` and `managed` changes. One line, no downside.

## `permissions: ["<all_urls>"]` is redundant with declarative `content_scripts.matches`

For declarative content scripts the `matches` patterns already imply host access. Dynamic APIs
(`contentScripts.register`, `tabs.executeScript`) *do* need the explicit host permission —
declarative ones don't. Current permission set is `["storage", "menus"]` and nothing more.

## `data_collection_permissions` declaration

Mozilla's review now expects an explicit `browser_specific_settings.gecko.data_collection_permissions`
block. Declare `["none"]` if you collect nothing — speeds up review.

## `chrome.*` vs `browser.*` namespace mixing

Firefox supports both. `browser.*` is Promise-based; `chrome.*` is callback-based (and also returns
Promises in Firefox when no callback is passed). Use `browser.*` for Firefox-only APIs
(`browser.menus` and its `browser_action` context), `chrome.*` for cross-browser ones.

## Firefox-only: `menus` with `contexts: ["browser_action"]`

Right-clicking the toolbar icon can carry extension menu items. `menus.onShown` + `menus.update` +
`menus.refresh()` lets you retitle the entry *just before it renders* — which is how the entry can
read "Disable on this site" vs "Excluded via example.com" per tab. `onShown` and `onClicked` both
receive the `tab`, so no `tabs` permission is needed here either.

## MV2 vs MV3 for Firefox

Firefox still ships MV2 with no announced removal date. For a persistent background script that
only seeds storage and paints a badge, MV2 is simpler than MV3's service-worker model. Migrate when
forced, not before.

## Hostname suffix matching

`host === entry || host.endsWith("." + entry)` covers a domain and its subdomains without matching
siblings — `example.com` covers `sub.example.com` but not `other-example.com`, and `github.com` does
not cover `raw.githubusercontent.com`. Skip falsy entries (`if (!entry) continue`) so a poisoned
empty string can't match everything.

## Validate user-input-derived values before they hit shared state

The popup derives its hostname from `tabs[0].url`. Pages without one (`file://`, `about:blank`,
`moz-extension://`) yield `""`. In v1.2 an empty string pushed into `disabledSites` produced invalid
match patterns that made `contentScripts.register()` throw and silently killed the curtain on *all*
sites. Two-level guard: disable the UI element when the input is invalid **and** validate in the
mutation handler.

---

# Superseded approaches (v1.0–v1.4)

Kept for the transferable insight. None of this is in the current codebase.

## Permanent dark paint (the wrong core model)

v1.0–v1.4 painted `html { background-color: #1a1a1a }` at user origin and relied on author CSS to
override it via cascade. Everything else in those versions was scaffolding over that model's failure
modes. On sites that never set their own background it never ceded — pages stayed dark indefinitely,
which is the bug that reached users. Replaced wholesale in v1.5.

**The lesson worth keeping:** when a feature needs escalating workarounds (kinetic → filter → forced
lists) to survive, stop and re-derive the core model from the user's actual intent. The simpler model
deleted ~80% of the code and every workaround at once.

Related dead detail: `body { background-color: inherit }` existed only to stop `<body>` snapping back
to white under that model.

## Dynamic `browser.contentScripts.register()`

Used in v1.2 to implement per-site exclusion by re-registering with `excludeMatches`. Firefox exposes
it on `browser.*`, it returns a handle with `.unregister()`, there's no `update()`, and it requires
explicit `<all_urls>` host permission that declarative scripts don't.

**Why it was abandoned:** dynamic registration is only *best-effort* `document_start`. The CSS lands
microseconds-to-milliseconds after paint begins on cached/fast loads, so every refresh flashed white
— a worse regression than the bug it fixed.

**Durable rule:** for CSS that must hit first paint on every navigation, use declarative
`content_scripts.css`. Use dynamic registration only for CSS that can afford to be a frame late.

Two corollaries from that era, both now moot: when the background owns registration the content
script must not re-decide state at startup (it double-applies), and "keep the base declarative, add
an override for the excluded allowlist" beats "make the base conditional".

## Kinetic curtain (`!important` + removal at `window.load`)

Author-origin `!important` `<style>` injected at `document_start`, removed after load. Beat sites
that inline their background in the initial HTML response (user-origin normal loses to author
normal; author `!important` wins).

**Why it was abandoned:** it painted backgrounds dark while leaving the page's own dark text visible
— light-themed sites became unreadable dark-on-dark during load. The opaque overlay solves the same
problem without the readability cost, because it hides the text too.

**Durable CSS fact:** at the same origin `!important` always beats normal, which is why author-origin
`!important` defeats inline author styles that user-origin CSS cannot.

## CSS Filter+ (`invert(1) hue-rotate(180deg)`)

v1.4's attempt to fix kinetic's readability problem. Chained, these invert **lightness** while
**preserving hue** — Dark Reader's "Filter+" mode. `invert(1)` flips RGB (moving each hue to its
complement); `hue-rotate(180deg)` rotates it back. Grayscale is unaffected by the rotate, so it just
inverts.

Gotchas worth remembering: `filter` on `html` creates a new stacking context (breaking
`position: fixed`); images/video/svg need a counter-filter to double-invert back; monochrome SVG
icons still come out wrong; and to end up dark *after* the filter you must author the color light
(`#e5e5e5` → `#1a1a1a`).

## Two-tier kinetic, `forcedSites`, and the mutex

v1.4 split the kinetic into a visually-neutral tier (for the storage-read window) and a filter tier
(only on opted-in `forcedSites`), swapped via atomic `style.textContent` replacement to avoid a blink
between tiers. `forcedSites` and `disabledSites` were mutually exclusive, enforced at both UI and
handler level.

**Durable bits:** (1) unconditional-inject-then-conditionally-remove eliminates async-storage races,
at the cost of brief over-application; (2) when two lists are conceptually exclusive, enforce it in
the UI *and* the mutation handler — UI alone leaves storage corruptible, handler alone leaves the UI
showing impossible state.

All of it deleted in v1.5. If opt-in mode is ever revived, do it as a single `mode` key selecting
which list is consulted — not two live lists needing a mutex.

## The light-themed-SPA ceiling

Under the old model, Gmail/Docs-class SPAs forced a choice: no `!important` meant their inline
`html{background:#fff}` beat us (flash), and `!important` meant dark bled through their transparent
inner shells (unreadable). No middle ground without per-element knowledge of each SPA.

The opaque overlay dissolves the dilemma — it covers the SPA during load and gets out of the way
after, so neither horn applies.
