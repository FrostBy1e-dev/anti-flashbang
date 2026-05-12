# LEARNING.md — Anti-Flashbang

## The `body { inherit }` trick

To kill the white flash you have to paint `<html>` dark *before* `<body>` parses, AND keep `<body>` from snapping back to white when it does parse.

```css
html { background-color: #1a1a1a !important }
body { background-color: inherit  !important }
```

Without the `body` rule, the parser renders the default white `<body>` background as soon as the body tag opens and the flash still happens. With `inherit`, `<body>` adopts `<html>`'s color until the real stylesheet replaces it.

## `run_at: document_start` is non-negotiable

`document_end` or `document_idle` lose the race against first paint — flash happens before the script runs. Only `document_start` is early enough.

## `all_frames: true` for iframes

Iframes flash too. Default is `false`. Set explicitly.

## Removing the curtain cleanly

On `window.load`, remove the injected `<style>` element. Author stylesheets have arrived by then; the page renders as intended. Guard with a `curtainRemoved` flag to make re-removal a no-op.

## Live toggle pattern

`chrome.storage.onChanged` listener handles enable/disable without a page reload. On re-enable mid-session, only re-inject if load hasn't fired yet — otherwise it's just a delayed no-op that gets cleaned up immediately.

## MV2 vs MV3 for Firefox

Firefox still ships MV2 long-term and has no announced removal date. For a 1-line background listener, MV2 with `background.scripts` is simpler than MV3's service-worker model. Migrate only when forced.

## `data_collection_permissions` declaration

Mozilla's review process now expects an explicit `browser_specific_settings.gecko.data_collection_permissions` block. Declare `["none"]` if you don't collect anything — speeds up review.
