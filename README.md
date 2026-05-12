# Anti-Flashbang

Firefox extension that kills the white-flash on page load.

Dark background only. No per-element inversion. No broken pages.

## What it does

Most pages load with a white `<html>` background until their own CSS arrives. On a dark setup at night, that's a flashbang. Dark Reader–style extensions fix it by inverting everything, which mangles images, breaks already-dark sites, and tanks performance.

This extension takes the minimum-viable approach:

1. Inject a single `<style>` block at `document_start` that paints `<html>` `#1a1a1a` before first paint.
2. Make `<body>` inherit the dark, so the parser doesn't snap back to white when `<body>` opens.
3. Remove the style block on `window.load` — the real page renders untouched.

That's the entire extension. ~50 LOC.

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

When disabled, the curtain is not injected and any existing curtain is removed immediately.

## Files

| File | Role |
|---|---|
| `manifest.json` | MV2 WebExtension manifest |
| `content.js` | Curtain inject/remove logic (the only meaningful code) |
| `background.js` | Sets `enabled: true` on install |
| `popup.html` / `popup.js` | Toolbar popup with the on/off toggle |
| `audit.html` | Self-test page — verifies curtain injection, dark background, and post-load removal |
| `icons/` | 16 / 48 / 128 px PNG icons |
| `anti-flashbang.xpi` | Packaged build |

## Permissions

| Permission | Why |
|---|---|
| `storage` | Persist the on/off toggle |
| `<all_urls>` | Content script must run on every page — flash can happen anywhere |

Declares `data_collection_permissions: ["none"]`. No telemetry. No network calls. No remote code.

## How it works

`content.js` runs at `document_start` with `all_frames: true` (iframes flash too).

```js
html { background-color: #1a1a1a !important }
body { background-color: inherit  !important }
```

The `body { inherit }` rule is the load-bearing trick. Without it, the parser would render the default white `<body>` background and the flash would still happen. With it, `<body>` adopts `<html>`'s dark until the real stylesheet replaces it.

On `window.load` the `<style id="anti-flashbang-curtain">` element is removed and the page renders as the author intended. `storage.onChanged` handles live toggling without a reload.

## Audit

Open `audit.html` directly in Firefox to verify behavior:

- Curtain present at parse time
- Computed `<html>` background is dark (R < 50)
- Curtain removed ~100 ms after `load`

Note: Firefox does not expose `performance.getEntriesByType("navigation")` for `file://` URLs, so the timing block will be empty when opened that way. Not a bug.

## Repacking the XPI

```bash
zip -r anti-flashbang.xpi \
    manifest.json content.js background.js \
    popup.html popup.js audit.html icons/
```

## License

[MIT](LICENSE).
