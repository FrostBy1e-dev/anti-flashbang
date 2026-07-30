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

## Usage

Click the toolbar icon → the popup shows:

- **Loading curtain** — global on/off toggle. State persists via `storage.local`.
- **Enable on this site** — per-site toggle for the current hostname. Unchecking it adds the site to the excluded list (curtain lifts immediately there). Checked by default.
- **Excluded sites** — scrollable list of hostnames with remove (×) buttons.

### Per-site exclusion

Excluded sites lift the curtain immediately at `document_start` instead of waiting for load, so the overlay is gone within ~1 frame (the time it takes to read `storage.local`).

**Match scope:** each excluded hostname covers itself and all subdomains. Adding `example.com` also excludes `sub.example.com`, `a.b.example.com`, etc. It does NOT cover sibling domains like `other-example.com` or `raw.githubusercontent.com` (not a subdomain of `github.com`).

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
| `content.js` | Lift controller — adds the lifted class at `DOMContentLoaded` / safety timeout |
| `background.js` | Storage seed (`reason === "install"`) + update migration |
| `popup.html` / `popup.js` | Toolbar popup with global + per-site toggles and excluded list |
| `audit.html` | Self-test page |
| `icons/` | 16 / 48 / 128 px PNG icons |
| `anti-flashbang.xpi` | Packaged build |

## Permissions

| Permission | Why |
|---|---|
| `storage` | Persist the on/off toggle and per-site excluded list |

That's the only permission. The curtain is declarative (`content_scripts` with its own `matches`), so no `<all_urls>` host permission is needed. Declares `data_collection_permissions: ["none"]`. No telemetry. No network calls. No remote code.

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
// content.js — lift at DOMContentLoaded or a 3s safety timeout
function lift() { document.documentElement.classList.add("anti-flashbang-lifted"); }
```

- **Before load:** the opaque `::before` overlay covers everything → solid dark, no white flash, no dark-on-dark.
- **At `DOMContentLoaded` (or the safety timeout):** `content.js` adds `.anti-flashbang-lifted` → overlay hidden → real page revealed.
- **Disabled / global-off:** `content.js` lifts immediately, so no curtain.

`pointer-events: none` plus the safety timeout guarantee a stuck curtain can never trap the user.

`background.js` only seeds storage on install and migrates on update — there's no dynamic registration to manage, since the curtain is declarative.

## Audit

Open `audit.html` as a temporary add-on page (from an http(s) context) to verify:

- `html::before` overlay rule present (`#1a1a1a`, top z-index) at parse time
- `.anti-flashbang-lifted` appears shortly after load (curtain lifts)
- `disabledSites` is an array; `forcedSites` is absent (removed in v1.5)
- Manual checks for transient behavior, safety timeout, exclusion, subdomain coverage, CSP-strict sites, and the global toggle

Note: Firefox does not inject content scripts on `file://` by default and doesn't expose `performance.getEntriesByType("navigation")` for `file://` URLs — open the audit from a real page context, not directly off disk.

## Repacking the XPI

```bash
zip -r anti-flashbang.xpi \
    manifest.json content.js background.js curtain.css \
    popup.html popup.js audit.html icons/
```

## License

[MIT](LICENSE).
