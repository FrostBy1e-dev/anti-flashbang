# LEARNING.md — Anti-Flashbang

## User-origin CSS via `content_scripts.css`

In Firefox, CSS files declared in a manifest `content_scripts[].css` array are injected at **user-stylesheet origin** by the browser, not as page DOM nodes. Two consequences:

1. **Bypasses page CSP.** Strict sites with `style-src 'self'` (banks, GitHub) cannot block them — they're not page-level styles.
2. **Naturally cedes to author CSS.** Without `!important`, the cascade order is `UA normal < User normal < Author normal`. The author always wins once their stylesheet arrives.

This pattern lets you "pre-paint" a page-load color without ever needing to remove the style. Just write user-origin rules without `!important` and let the cascade do its job.

## Don't use `!important` if you want the author to override later

Old approach (JS-injected `<style>` with `!important`) required a removal listener on `window.load` because `!important` won't cede. Switching to user-origin + no `!important` deletes the removal logic entirely. Less code, fewer race conditions, fewer edge cases.

## `body { background-color: inherit }`

To kill the white flash you have to paint `<html>` dark AND keep `<body>` from snapping back to white when it parses. The `body { inherit }` rule makes body adopt html's color until the real stylesheet replaces it.

## `run_at: document_start` is non-negotiable

`document_end` or `document_idle` lose the race against first paint — flash happens before the script runs. Only `document_start` is early enough.

## `all_frames: true` for iframes

Iframes flash too. Default is `false`. Set explicitly.

## `chrome.runtime.onInstalled` fires for updates too

The listener fires for `install`, `update`, `browser_update`, and `shared_module_update`. If you're seeding default state, gate on `details.reason === "install"` or you'll wipe user preferences on every update.

## `chrome.storage.local` is async — no sync read at `document_start`

There is no synchronous way to read extension storage. Any "read state then decide whether to inject" pattern has a flash window equal to one storage roundtrip. To eliminate that window entirely you need either:

- Dynamic `contentScripts.register()` from the background, where the background owns the state and registers/unregisters the script.
- A different state-storage mechanism (none exist that are both sync-readable from a content script and shared across all tabs).

## `permissions: ["<all_urls>"]` is redundant with declarative `content_scripts.matches`

For declarative content scripts, the `matches` patterns inside `content_scripts` already imply the host access. Listing `<all_urls>` again in the top-level `permissions` field doesn't grant more capability. Dynamic APIs like `contentScripts.register` or `tabs.executeScript` *do* need the explicit host permission — declarative ones don't.

## `data_collection_permissions` declaration

Mozilla's review process now expects an explicit `browser_specific_settings.gecko.data_collection_permissions` block. Declare `["none"]` if you don't collect anything — speeds up review.

## MV2 vs MV3 for Firefox

Firefox still ships MV2 long-term and has no announced removal date. For a one-line background listener, MV2 with `background.scripts` is simpler than MV3's service-worker model. Migrate only when forced.
