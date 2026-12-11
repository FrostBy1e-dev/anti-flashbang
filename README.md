# Anti-Flashbang

Firefox extension that kills the white-flash on page load with a transient dark curtain.

No permanent dark mode. No per-element inversion. No broken pages.

## What it does

Most pages load with a white `<html>` background until their own CSS arrives. On a dark setup at night, that blank white frame is a flashbang. Dark Reader–style extensions fix it by inverting everything permanently, which mangles images, breaks already-dark sites, and tanks performance.

This extension acts like a literal curtain:

1. At first paint, an **opaque dark overlay** (`html:not([data-anti-flashbang="lifted"])::before`, `#1a1a1a`, top z-index, scoped to `@media screen`) covers the whole viewport — you see solid dark, never the white flash, and never dark-on-dark text (the overlay hides the page entirely while it loads).
2. Once the page and its stylesheets are ready (`DOMContentLoaded` plus pending `link[rel~="stylesheet"]` loads, or a 3-second JS safety timeout — whichever comes first), `content.js` sets `data-anti-flashbang="lifted"` on `<html>`.
3. Once lifted, the overlay rule no longer matches, so `curtain.css` contributes zero rules to the loaded page and leaves any site-authored `html::before` untouched.

The overlay is declarative author-level CSS (manifest `content_scripts.css`, injected at `document_start` after page sheets), so it paints before the page and isn't blocked by strict page CSP. The lift is a single attribute write — also CSP-safe. Even if no script runs, a 4-second CSS `@keyframes` animation forces the overlay hidden (fail-open).

### What it does NOT do

A curtain that lifts on load only covers the **loading** phase. Once it lifts, the page's real background shows — so a white page is still white after it loads. This kills the blank-white-frame flash during navigation/reload (including tabs reloaded by auto-discard extensions), but it does not darken an *already-loaded* light page. That would be permanent dark mode, which breaks light sites — exactly what this extension avoids.

## Upgrading from 1.x

Versions up to 1.2.1 darkened page backgrounds **permanently**, and had a bug where per-site exclusions and global-off silently failed to apply or stripped sites' own background colors.

2.0 removes that behavior entirely — the curtain lifts, so no page stays dark. Which means **old exclusions (or turning the extension off) are now counterproductive**: an excluded site skips the curtain during load too, so it flashes white again for no benefit.

On first run after the update, if you had excluded sites or the extension disabled, the popup shows a one-time notice offering to clear the list or turn Anti-Flashbang back on. It never modifies or clears your settings on its own.

## Usage

Click the toolbar icon → the popup shows:

- **Loading curtain** — global on/off toggle. State persists via `storage.local`.
- **Enable on this site** — per-site toggle for the current hostname. Unchecking it adds the site to the excluded list (curtain lifts immediately there). Checked by default. When it can't be used — extension globally off, no hostname, or the site is covered by a parent-domain exclusion — it's grayed out with the reason shown rather than silently doing nothing.
- **Excluded sites** — scrollable list of hostnames with remove (`×`) buttons.

### From the toolbar icon

- **Badge** — the icon shows `OFF` globally when disabled, and `OFF` per-tab on excluded sites; nothing when it's active.
- **Right-click the icon** → "Disable on &lt;host&gt;" / "Enable on &lt;host&gt;" — toggles the current site without opening the popup. Grayed with an explanation when a click wouldn't do anything.

### Per-site exclusion & global off

Excluded sites and global-off lift the curtain immediately at `document_start` instead of waiting for load, so the overlay is gone within ~1 frame (the time it takes to read `storage.local`).

**Match scope:** each excluded hostname covers itself and all subdomains. Adding `example.com` also excludes `sub.example.com`, `a.b.example.com`, etc. It does NOT cover sibling domains like `other-example.com` or `raw.githubusercontent.com` (not a subdomain of `github.com`).

To re-enable a single subdomain that's covered by a parent entry, remove the parent from the excluded list and add the specific hosts you want excluded.

**Live toggle:** disabling the current site (or the global toggle) while a slow page is still loading lifts the curtain right away — no reload needed. A new curtain applies on the next navigation.

## Install

### From the packaged build

`anti-flashbang.xpi` is in the repo root.

- Firefox: `about:addons` → gear icon → **Install Add-on From File…** → pick `anti-flashbang.xpi`.
- For unsigned local installs, you may need Firefox Developer / Nightly / ESR, or set `xpinstall.signatures.required = false` in `about:config`.

### Temporary load (development)

1. Open `about:debugging#/runtime/this-firefox`.
2. **Load Temporary Add-on…** → pick `manifest.json`.
3. The extension stays loaded until the browser restarts.

## Files

| File | Role |
|---|---|
| `manifest.json` | MV2 WebExtension manifest |
| `common.js` | Shared host normalization and suffix-matching helpers |
| `curtain.css` | The curtain — `@media screen` opaque `html:not([data-anti-flashbang="lifted"])::before` overlay + 4s CSS fail-open ceiling |
| `content.js` | Lift controller — arms 3s safety timer, waits for DOM + pending stylesheets, heals root replacements/attribute wipes, answers state queries |
| `background.js` | Storage seed + migration, global/per-tab badge, toolbar-icon menu |
| `popup.html` / `popup.js` | Toolbar popup with global + per-site toggles, excluded list, upgrade notice |
| `audit.html` | Manual/dev self-test page — **dev tooling, not shipped in the XPI** |
| `tests/afprobe.py` | Headless Firefox Marionette verification suite — **not shipped in the XPI** |
| `icons/` | 16 / 48 / 128 px PNG icons |
| `anti-flashbang.xpi` | Packaged build |

## Permissions

| Permission | Why |
|---|---|
| `storage` | Persist the on/off toggle, per-site excluded list, and one-time v2 notice flag |
| `menus` | The right-click toggle on the toolbar icon |
| `<all_urls>` | Allows the popup and icon menu to read the active tab's hostname on pre-existing or discarded tabs without requesting the broader `tabs` permission (already implied by `content_scripts.matches` and present in v1.2.1; triggers no additional install prompt) |

Declares `data_collection_permissions: ["none"]`. No telemetry. No network calls. No remote code.

## How it works

```css
/* curtain.css — author-level declarative CSS, injected at document_start */
@media screen {
  html:not([data-anti-flashbang="lifted"])::before {
    content: "" !important;
    display: block !important;
    position: fixed !important;
    inset: 0 !important;
    background: #1a1a1a !important;
    z-index: 2147483647 !important;
    pointer-events: none !important;
    animation: anti-flashbang-fail-open 0s linear 4s forwards !important;
  }
}
```

- **Before load:** the opaque `::before` overlay covers everything → solid dark, no white flash, no dark-on-dark.
- **At `DOMContentLoaded` + stylesheets settled (or 3s JS timeout / 4s CSS fallback):** `content.js` sets `data-anti-flashbang="lifted"` → rule stops matching → zero CSS footprint on the loaded page.
- **Self-healing:** a `MutationObserver` on `<html>` attributes and `document` root replacement re-applies the attribute if a framework wipes `<html>` or calls `document.open()`.
- **Disabled / global-off:** `content.js` lifts immediately (~1 frame).

## Audit & Testing

Run the automated headless Firefox suite (`tests/afprobe.py`, stdlib only):

```bash
python3 -I tests/afprobe.py --xpi anti-flashbang.xpi
```

`audit.html` covers quick interactive inspection in two contexts (reports the inapplicable half as N/A):

- **Served over http(s)** — checks that `data-anti-flashbang="lifted"` is present after load and includes the 5-item manual checklist (popup host display, right-click icon menu, `OFF` badge behavior, strict CSP on `github.com`, and a heavy light site).
- **Opened as an extension page** (`about:debugging` → this add-on → `audit.html`) — inspects `browser.storage.local` keys and `showV2Notice`.

## Repacking the XPI

`curtain.css` and `common.js` **must** be included. `audit.html` and `tests/` are deliberately excluded.

```bash
rm -f anti-flashbang.xpi
zip -r anti-flashbang.xpi \
    manifest.json common.js content.js background.js curtain.css \
    popup.html popup.js icons/
```

Lint before shipping:

```bash
npx --yes web-ext lint --source-dir . --ignore-files anti-flashbang.xpi audit.html tests
```

## License

[MIT](LICENSE).
