# Anti-Flashbang

Firefox extension that kills the white-flash on page load with a transient dark curtain.

No permanent dark mode. No per-element inversion. No broken pages.

## What it does

Most pages load with a white `<html>` background until their own CSS arrives. On a dark setup at night, that blank white frame is a flashbang. Dark Reader–style extensions fix it by inverting everything permanently, which mangles images, breaks already-dark sites, and tanks performance.

This extension acts like a literal curtain:

1. At first paint, an **opaque dark overlay** (`html::before`, `#1a1a1a`, top z-index) covers the whole viewport — you see solid dark, never the white flash, and never dark-on-dark text (the overlay hides the page entirely while it loads).
2. When the page is ready (`DOMContentLoaded`, or a 3-second safety timeout — whichever comes first), `content.js` adds a class to `<html>` that hides the overlay. The curtain **lifts** and the page renders in its real colors.

The overlay is declarative user-origin CSS (manifest `content_scripts.css`), so it paints before the page and isn't blocked by strict page CSP. The lift is just a `className` write — also CSP-safe.

### What it does NOT do

A curtain that lifts on load only covers the **loading** phase. Once it lifts, the page's real background shows — so a white page is still white after it loads. This kills the blank-white-frame flash during navigation/reload (including tabs reloaded by auto-discard extensions), but it does not darken an *already-loaded* light page. That would be permanent dark mode, which breaks light sites — exactly what this extension avoids.

## Upgrading from 1.x

Versions up to 1.2.1 darkened page backgrounds **permanently**, which meant sites that never set their own background stayed dark after loading. The usual workaround was to add those sites to the excluded list.

2.0 removes that behavior entirely — the curtain lifts, so no page stays dark. Which means **old exclusions are now counterproductive**: an excluded site skips the curtain during load too, so it flashes white again for no benefit.

On first run after the update, the popup shows a one-time notice offering to clear the list. It never clears anything on its own. If you'd rather keep the list, hit **Keep it** and the notice won't come back.

## Usage

Click the toolbar icon → the popup shows:

- **Loading curtain** — global on/off toggle. State persists via `storage.local`.
- **Enable on this site** — per-site toggle for the current hostname. Unchecking it adds the site to the excluded list (curtain lifts immediately there). Checked by default. When it can't be used — extension globally off, no hostname, or the site is covered by a parent-domain exclusion — it's grayed out with the reason shown rather than silently doing nothing.
- **Excluded sites** — scrollable list of hostnames with remove (×) buttons.

### From the toolbar icon

- **Badge** — the icon shows `OFF` on any tab where the curtain isn't active (globally off, or site excluded), and nothing when it's working. Pages where content scripts don't run (`about:`, extension pages) show no badge.
- **Right-click the icon** → "Disable on this site" / "Enable on this site" — toggles the current site without opening the popup. Grayed with an explanation when a click wouldn't do anything.

Neither needs the `tabs` permission: the content script reports its own hostname and state, and the background reads `sender.tab.id`.

### Per-site exclusion

Excluded sites lift the curtain immediately at `document_start` instead of waiting for load, so the overlay is gone within ~1 frame (the time it takes to read `storage.local`).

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
| `curtain.css` | The curtain — opaque `html::before` overlay + `.anti-flashbang-lifted` hide rule (user-origin) |
| `content.js` | Lift controller — arms the safety timer, lifts at `DOMContentLoaded`, reports state for the badge |
| `background.js` | Storage seed + migration, per-tab badge, toolbar-icon context menu |
| `popup.html` / `popup.js` | Toolbar popup with global + per-site toggles, excluded list, upgrade notice |
| `audit.html` | Self-test page — **dev tooling, not shipped in the XPI** |
| `icons/` | 16 / 48 / 128 px PNG icons |
| `anti-flashbang.xpi` | Packaged build |

## Permissions

| Permission | Why |
|---|---|
| `storage` | Persist the on/off toggle and per-site excluded list |
| `menus` | The right-click toggle on the toolbar icon |

That's all of it. The curtain is declarative (`content_scripts` with its own `matches`), so no `<all_urls>` host permission is needed, and the per-tab badge deliberately avoids `tabs`. Declares `data_collection_permissions: ["none"]`. No telemetry. No network calls. No remote code.

## How it works

```css
/* curtain.css — user-origin, injected at document_start */
html::before {
  content: "";
  position: fixed;
  top: 0; left: 0;
  width: 100%; height: 100%;
  background-color: #1a1a1a;
  z-index: 2147483647;
  pointer-events: none;
}
html.anti-flashbang-lifted::before { display: none !important; }
```

```js
// content.js — the failsafe is armed before any async work, not inside it
safetyTimer = setTimeout(lift, SAFETY_TIMEOUT_MS);
function lift() { document.documentElement.classList.add("anti-flashbang-lifted"); }
```

- **Before load:** the opaque `::before` overlay covers everything → solid dark, no white flash, no dark-on-dark.
- **At `DOMContentLoaded` (or the safety timeout):** `content.js` adds `.anti-flashbang-lifted` → overlay hidden → real page revealed.
- **Disabled / global-off:** `content.js` lifts immediately, so no curtain.

`pointer-events: none` plus the safety timeout guarantee a stuck curtain can never trap the user. The timer is armed synchronously at `document_start`, so even if the storage read never resolves — an extension reload mid-load drops pending callbacks — the curtain still lifts.

`background.js` seeds storage on install, migrates on update, paints the badge, and owns the icon menu. There's no dynamic registration to manage, since the curtain is declarative.

## Audit

`audit.html` can only test half the extension in any one context, and reports the other half as N/A rather than as a failure:

- **Served over http(s)** (e.g. `python3 -m http.server`, with the extension loaded) — the content script runs, so the overlay rule and the post-load lift are checked. `chrome.storage` is not exposed to page scripts, so storage is N/A.
- **Opened as an extension page** (`about:debugging` → this add-on → `audit.html`) — storage keys and the migration flag are checked. Firefox does not inject content scripts into `moz-extension://` pages, so the curtain is N/A.

It also carries a manual checklist covering transient lift, safety timeout, exclusion and subdomain behavior, the badge, the icon menu, the upgrade notice, and CSP-strict / iframe-heavy pages.

## Repacking the XPI

`curtain.css` **must** be included — it is the curtain; without it the extension installs cleanly and does nothing. `audit.html` is deliberately excluded.

```bash
zip -r anti-flashbang.xpi \
    manifest.json content.js background.js curtain.css \
    popup.html popup.js icons/
```

Lint before shipping:

```bash
npx --yes web-ext lint --source-dir . --ignore-files anti-flashbang.xpi audit.html
```

## License

[MIT](LICENSE).
