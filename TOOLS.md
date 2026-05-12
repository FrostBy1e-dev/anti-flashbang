# TOOLS.md — Anti-Flashbang

## Runtime

- **Firefox** — primary target. MV2 still fully supported.
- **Chrome / Chromium** — not officially supported (manifest uses `browser_specific_settings.gecko`), but the content-script logic is portable. Would need a Chromium-flavored manifest if targeted.

## APIs used

- `chrome.storage.local` — persists `enabled` boolean.
- `chrome.storage.onChanged` — live toggling without reload.
- `chrome.runtime.onInstalled` — seeds initial state.
- DOM: `document.createElement`, `document.head || document.documentElement`, `window.addEventListener("load", ...)`.

## Build

No bundler. No transpiler. Plain JS + HTML + a manifest.

Repack:

```bash
zip -r anti-flashbang.xpi \
    manifest.json content.js background.js \
    popup.html popup.js audit.html icons/
```

## Optional dev tools (not currently used)

- `web-ext` — Mozilla's official CLI for lint / run / sign. Worth pulling in if this ever ships to AMO.
- `addons-linter` — what `web-ext lint` wraps. Catches manifest issues.
