# BRAIN.md — Anti-Flashbang

## Current state

Extension is feature-complete at v1.0. Ships as a Firefox MV2 WebExtension.

- `content.js` injects a dark `<style>` curtain at `document_start`, removes it on `window.load`.
- `popup.html` / `popup.js` provide a single on/off toggle persisted via `storage.local`.
- `background.js` seeds `enabled: true` on install.
- `audit.html` self-tests curtain injection, dark background, and post-load removal.
- Packaged build lives at `anti-flashbang.xpi`.

## Done

- Core inject/remove logic working.
- Live toggle via `storage.onChanged` (no reload required).
- `all_frames: true` so iframes don't flash.
- Self-audit page.
- README, LICENSE (MIT), .gitignore, memory files.

## Next (if/when picked back up)

- MV3 migration: `background.scripts` → `background.service_worker` for forward-compat. Not urgent — FF still supports MV2.
- Ship `audit.html` as a `web_accessible_resource` so it can load from `moz-extension://` and expose real navigation timing.
- Decide whether to publish to AMO — would need signing review + listing.
- Consider configurable curtain color (default `#1a1a1a`).

## Blockers

None.
