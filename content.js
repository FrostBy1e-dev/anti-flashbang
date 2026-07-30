// Anti-Flashbang — lift controller.
// The opaque curtain is painted by curtain.css (user-origin, document_start).
// This script only decides WHEN to lift it: at DOMContentLoaded, or a safety
// timeout, whichever comes first. On disabled sites it lifts immediately.

const LIFTED_CLASS = "anti-flashbang-lifted";
const SAFETY_TIMEOUT_MS = 3000; // lift even if DOMContentLoaded never fires

let safetyTimer = null;

function lift() {
  if (safetyTimer !== null) {
    clearTimeout(safetyTimer);
    safetyTimer = null;
  }
  document.documentElement.classList.add(LIFTED_CLASS);
}

// Armed synchronously at document_start, BEFORE any async work. If the storage
// read below never resolves — an extension reload/update mid-load invalidates
// this script's context and the callback is dropped — the curtain still lifts.
// Nothing after this point can leave the page covered indefinitely.
safetyTimer = setTimeout(lift, SAFETY_TIMEOUT_MS);

function isHostMatched(hostname, list) {
  for (const entry of list) {
    if (!entry) continue;
    if (hostname === entry || hostname.endsWith("." + entry)) return true;
  }
  return false;
}

function scheduleLift() {
  const done = () => requestAnimationFrame(lift); // align to a paint boundary
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", done, { once: true });
  } else {
    done();
  }
}

// Tell the background script what this tab's state is, so it can badge the
// toolbar icon and title the context-menu entry for this tab.
function reportState(active) {
  try {
    const sent = chrome.runtime.sendMessage({
      type: "af-state",
      host: location.hostname,
      active
    });
    // During browser startup a content script can beat the background script's
    // listener, which rejects with "receiving end does not exist". Swallow it —
    // an unhandled rejection here would log on every tab at startup, and the
    // badge is cosmetic.
    if (sent && typeof sent.catch === "function") sent.catch(() => {});
  } catch (_) {
    // Context invalidated (extension reloading).
  }
}

function resolveState(data) {
  const enabled = data.enabled !== false;
  const disabledSites = data.disabledSites || [];
  return !(!enabled || isHostMatched(location.hostname, disabledSites));
}

// Decide once at document_start.
chrome.storage.local.get(["enabled", "disabledSites"], (data) => {
  const active = resolveState(data);
  reportState(active);
  if (!active) {
    lift(); // hide the curtain right away on opted-out sites
    return;
  }
  scheduleLift();
});

// Live toggle: if the user disables this site / turns the extension off while
// the curtain is still up (slow page), lift now. One-directional — never
// re-curtain an already-loaded page (a new curtain applies on next navigation).
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") return;
  if (!changes.enabled && !changes.disabledSites) return;
  chrome.storage.local.get(["enabled", "disabledSites"], (data) => {
    const active = resolveState(data);
    reportState(active);
    if (!active) lift();
  });
});
