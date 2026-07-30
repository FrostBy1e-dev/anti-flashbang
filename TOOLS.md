# TOOLS.md — Anti-Flashbang

## Runtime

- **Firefox** — primary target. MV2 still fully supported.
- **Chrome / Chromium** — not officially supported (manifest uses `browser_specific_settings.gecko`,
  and the icon menu uses the Firefox-only `browser.menus` `browser_action` context). The curtain
  logic itself is portable; would need a Chromium-flavored manifest and a `chrome.contextMenus`
  fallback if targeted.

## APIs used

- `chrome.storage.local` — persists `enabled`, `disabledSites`, `showV2Notice`.
- `chrome.storage.onChanged` — live toggling without reload (content, background, popup all listen;
  all guard on `areaName === "local"`).
- `chrome.runtime.onInstalled` — seeds initial state on install, migrates on update
  (uses `details.previousVersion` to decide whether to raise the v2.0 notice).
- `chrome.runtime.sendMessage` / `onMessage` — content script reports per-tab curtain state so the
  background can badge the icon **without** the `tabs` permission (`sender.tab.id` is enough).
- `chrome.browserAction.setBadgeText` / `setTitle` / `setBadgeBackgroundColor` / `setBadgeTextColor`
  — per-tab "OFF" badge.
- `chrome.tabs.onRemoved` — badge state cleanup. Works without the `tabs` permission.
- `browser.menus` (`create` / `onShown` / `update` / `refresh` / `onClicked`) with
  `contexts: ["browser_action"]` — right-click toggle on the toolbar icon.
- DOM: `document.documentElement.classList`, `requestAnimationFrame`, `DOMContentLoaded`.

## Build

No bundler. No transpiler. Plain JS + HTML + a manifest.

Repack (**must include `curtain.css`** — without it the extension silently does nothing;
`audit.html` is dev tooling and is deliberately left out of the shipped package):

```bash
zip -r anti-flashbang.xpi \
    manifest.json content.js background.js curtain.css \
    popup.html popup.js icons/
```

## Lint

`web-ext` is not installed locally; run it on demand via npx:

```bash
npx --yes web-ext lint --source-dir . --ignore-files anti-flashbang.xpi audit.html
```

Expected: `errors 0 / notices 0 / warnings 0`.

Ignoring `audit.html` is not cheating — it isn't in the shipped XPI. Linted with it included, it
raises one `INLINE_SCRIPT` warning (its self-test script is inline by design).

> **Note:** an `npx` → `npm` shell rewrite in this environment breaks the command above.
> Bypass with `rtk proxy "npx --yes web-ext lint ..."`.

## Optional dev tools (not currently used)

- `web-ext run` — launches a scratch Firefox profile with the extension loaded.
- `web-ext sign` — AMO signing via API keys, if submission is ever scripted.
