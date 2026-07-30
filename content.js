// Anti-Flashbang — lift controller.
// The opaque curtain is painted by curtain.css (user-origin, document_start).
// This script only decides WHEN to lift it: at DOMContentLoaded, or a safety
// timeout, whichever comes first. On disabled sites it lifts immediately.

const LIFTED_CLASS = "anti-flashbang-lifted";
const SAFETY_TIMEOUT_MS = 3000; // lift even if DOMContentLoaded never fires

function lift() {
  document.documentElement.classList.add(LIFTED_CLASS);
}

function isHostMatched(hostname, list) {
  for (const entry of list) {
    if (hostname === entry || hostname.endsWith("." + entry)) return true;
  }
  return false;
}

function scheduleLift() {
  const safety = setTimeout(lift, SAFETY_TIMEOUT_MS);
  const done = () => {
    clearTimeout(safety);
    requestAnimationFrame(lift);
  };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", done, { once: true });
  } else {
    done();
  }
}

// Decide once at document_start.
chrome.storage.local.get(["enabled", "disabledSites"], (data) => {
  const enabled = data.enabled !== false;
  const disabledSites = data.disabledSites || [];
  const disabled = !enabled || isHostMatched(location.hostname, disabledSites);
  if (disabled) {
    lift(); // hide the curtain right away on opted-out sites
    return;
  }
  scheduleLift();
});

// Live toggle: if the user disables this site / turns the extension off while
// the curtain is still up (slow page), lift now. One-directional — never
// re-curtain an already-loaded page (a new curtain applies on next navigation).
chrome.storage.onChanged.addListener((changes) => {
  if (!changes.enabled && !changes.disabledSites) return;
  chrome.storage.local.get(["enabled", "disabledSites"], (data) => {
    const enabled = data.enabled !== false;
    const disabledSites = data.disabledSites || [];
    if (!enabled || isHostMatched(location.hostname, disabledSites)) lift();
  });
});
