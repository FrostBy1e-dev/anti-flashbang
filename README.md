# Anti-Flashbang

Firefox extension that kills the white-flash on page load.

Dark background only. No per-element inversion. No broken pages.

## What it does

Most pages load with a white `<html>` background until their own CSS arrives. On a dark setup at night, that's a flashbang. Dark Reader–style extensions fix it by inverting everything, which mangles images, breaks already-dark sites, and tanks performance.

This extension takes the minimum-viable approach:

1. Declare `curtain.css` as a `content_scripts.css` entry in the manifest. The browser injects it at user-stylesheet origin at `document_start`, before any paint.
2. The CSS sets `<html>` to `#1a1a1a` and makes `<body>` inherit, so the parser doesn't snap back to white when `<body>` opens.
3. The rules carry no `!important`. Once the page's own author CSS arrives, it naturally overrides the curtain — no DOM mutation, no removal listener.

That's the entire extension.

## Install

### From the packaged build

`anti-flashbang.xpi` is in the repo root.

- Firefox: `about:addons` → gear icon → **Install Add-on From File…** → pick `anti-flashbang.xpi`.
- For unsigned local installs, you may need Firefox Developer / Nightly / ESR, or set `xpinstall.signatures.required = false` in `about:config`.

### Temporary load (development)

1. Open `about:debugging#/runtime/this-firefox`.
2. **Load Temporary Add-on…** → pick `manifest.json`.
3. The extension stays loaded until the browser restarts.

## Usage

Click the toolbar icon → toggle **Dark Background**. State persists via `storage.local`.

When disabled, `content.js` injects a small override stylesheet that reverts the curtain. When re-enabled, the override is removed and the curtain reapplies on the next page load.

## Files

| File | Role |
|---|---|
| `manifest.json` | MV2 WebExtension manifest |
| `curtain.css` | The actual curtain — user-origin CSS, no `!important` |
| `content.js` | Disabled-state override toggle (storage listener) |
| `background.js` | Seeds `enabled: true` on first install only |
| `popup.html` / `popup.js` | Toolbar popup with the on/off toggle |
| `audit.html` | Self-test page |
| `icons/` | 16 / 48 / 128 px PNG icons |
| `anti-flashbang.xpi` | Packaged build |

## Permissions

| Permission | Why |
|---|---|
| `storage` | Persist the on/off toggle |

The `matches: ["<all_urls>"]` inside `content_scripts` provides the host access for the curtain — no separate `<all_urls>` host permission needed.

Declares `data_collection_permissions: ["none"]`. No telemetry. No network calls. No remote code.

## How it works

```css
/* curtain.css — injected at user origin via manifest content_scripts.css */
html { background-color: #1a1a1a; }
body { background-color: inherit; }
```

The cascade:

- **Before author CSS loads:** UA defaults (transparent) lose to our user-origin rules → page paints dark.
- **`<body>` parses:** body inherits html → still dark.
- **Author CSS arrives:** author normal rules beat user normal rules → page renders exactly as the site intends.

No `!important`, no removal logic, no DOM mutation. Just cascade physics.

The `content.js` script is only there for the live-toggle case: when the user flips the popup to OFF, it injects a small override stylesheet that reverts our html/body bg. Flipping back ON removes the override.

## Audit

Open `audit.html` directly in Firefox to verify behavior:

- Computed `<html>` background is dark (R < 50) at parse time
- Override style absent when extension is enabled
- Manual checks for update-persistence and CSP-strict sites are listed on the page

Note: Firefox does not expose `performance.getEntriesByType("navigation")` for `file://` URLs, so the timing block will be empty when opened that way. Not a bug.

## Repacking the XPI

```bash
zip -r anti-flashbang.xpi \
    manifest.json content.js background.js curtain.css \
    popup.html popup.js audit.html icons/
```

## Known limitation

When the extension is toggled **off** mid-session, new page loads still paint the dark curtain for one storage roundtrip (~1 frame) before `content.js` applies the override. The async `chrome.storage` API can't be read synchronously at `document_start`. Eliminating this fully would require dynamic `contentScripts.register()` from the background script — possible, but the added complexity isn't worth it for a sub-frame flash.

## License

[MIT](LICENSE).
