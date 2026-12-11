// Anti-Flashbang — lift controller.
// The opaque curtain is painted by curtain.css (author-level declarative CSS,
// injected at document_start). This script only decides WHEN to lift it:
// once DOMContentLoaded and pending stylesheets settle, or a safety timeout,
// whichever comes first. On disabled sites it lifts immediately.

(() => {
  if (
    document.documentElement &&
    document.documentElement.namespaceURI !== "http://www.w3.org/1999/xhtml"
  ) {
    return;
  }

  const LIFT_ATTR = "data-anti-flashbang";
  const LIFT_VALUE = "lifted";
  const MAX_REASSERTS = 100; // stop fighting a page that keeps wiping it
  const SAFETY_TIMEOUT_MS = 3000; // lift even if DOMContentLoaded/CSS never settle

  const settledLinks = new WeakSet();
  const onLinkSettled = (e) => {
    if (e.target && e.target.tagName === "LINK") settledLinks.add(e.target);
  };
  document.addEventListener("load", onLinkSettled, true);
  document.addEventListener("error", onLinkSettled, true);

  let safetyTimer = null;
  let isLifted = false;
  let currentActive = true;
  let attrObserver = null;
  let docObserver = null;
  let observedRoot = null;
  let reasserts = 0;

  function disconnectObservers() {
    if (attrObserver) {
      attrObserver.disconnect();
      attrObserver = null;
    }
    if (docObserver) {
      docObserver.disconnect();
      docObserver = null;
    }
  }

  function markLifted() {
    const root = document.documentElement;
    if (
      root &&
      root.namespaceURI === "http://www.w3.org/1999/xhtml" &&
      root.getAttribute(LIFT_ATTR) !== LIFT_VALUE
    ) {
      root.setAttribute(LIFT_ATTR, LIFT_VALUE);
    }
  }

  function attachAttrObserver(root) {
    if (attrObserver) {
      attrObserver.disconnect();
      attrObserver = null;
    }
    observedRoot = root;
    if (!root || root.namespaceURI !== "http://www.w3.org/1999/xhtml") return;
    attrObserver = new MutationObserver(() => {
      if (
        root === document.documentElement &&
        root.getAttribute(LIFT_ATTR) !== LIFT_VALUE
      ) {
        if (++reasserts > MAX_REASSERTS) {
          disconnectObservers();
          return;
        }
        markLifted();
      }
    });
    attrObserver.observe(root, {
      attributes: true,
      attributeFilter: [LIFT_ATTR]
    });
  }

  // Pages that wipe <html> attributes or replace the root element (e.g. via
  // replaceChild or document.open) after load would otherwise bring the
  // curtain back over a finished page. Re-mark and re-attach as needed, up to
  // MAX_REASSERTS times; the CSS fail-open ceiling covers anything beyond.
  function guardLift() {
    if (docObserver && observedRoot === document.documentElement && attrObserver) return;
    attachAttrObserver(document.documentElement);
    if (docObserver) return;
    docObserver = new MutationObserver(() => {
      const root = document.documentElement;
      if (root !== observedRoot) {
        if (++reasserts > MAX_REASSERTS) {
          disconnectObservers();
          return;
        }
        attachAttrObserver(root);
        markLifted();
      }
    });
    docObserver.observe(document, { childList: true });
  }

  function lift() {
    isLifted = true;
    if (safetyTimer !== null) {
      clearTimeout(safetyTimer);
      safetyTimer = null;
    }
    markLifted();
    guardLift();
  }

  // Armed synchronously at document_start, BEFORE any async work. If the storage
  // read below never resolves — an extension reload/update mid-load invalidates
  // this script's context and drops pending promises — the curtain still lifts.
  safetyTimer = setTimeout(lift, SAFETY_TIMEOUT_MS);

  function triggerLift() {
    if (isLifted) return;
    // Background tabs throttle requestAnimationFrame to ~1 Hz; lift directly
    // when hidden so switching to a loaded tab never flashes the curtain.
    if (document.hidden) {
      lift();
    } else {
      requestAnimationFrame(lift);
    }
  }

  function waitForStylesheetsThenLift() {
    if (document.readyState === "complete") {
      triggerLift();
      return;
    }

    const links = document.querySelectorAll('link[rel~="stylesheet"]');
    const pending = [];
    for (const link of links) {
      if (!link.getAttribute("href")) continue;
      if (link.disabled) continue;
      if (link.relList && link.relList.contains("alternate")) continue;
      if (settledLinks.has(link)) continue;
      if (link.media && !window.matchMedia(link.media).matches) continue;
      let hasSheet = false;
      try {
        hasSheet = Boolean(link.sheet);
      } catch (_) {
        hasSheet = true;
      }
      if (!hasSheet) pending.push(link);
    }

    if (pending.length === 0) {
      triggerLift();
      return;
    }

    let remaining = pending.length;
    const onDone = () => {
      if (--remaining <= 0) triggerLift();
    };
    for (const link of pending) {
      link.addEventListener("load", onDone, { once: true });
      link.addEventListener("error", onDone, { once: true });
    }
    window.addEventListener("load", triggerLift, { once: true });
  }

  function scheduleLift() {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", waitForStylesheetsThenLift, {
        once: true
      });
    } else {
      waitForStylesheetsThenLift();
    }
  }

  function resolveState(data) {
    const enabled = data.enabled !== false;
    const disabledSites = Array.isArray(data.disabledSites) ? data.disabledSites : [];
    return enabled && !isHostMatched(location.hostname, disabledSites);
  }

  // Tell the background script what this tab's state is, so it can badge the
  // toolbar icon for this tab.
  function reportState(active) {
    currentActive = !!active;
    try {
      browser.runtime
        .sendMessage({
          type: "af-state",
          host: normalizeHost(location.hostname),
          active: currentActive
        })
        .catch(() => {});
    } catch (_) {
      // Context invalidated (extension reloading).
    }
  }

  // Decide once at document_start.
  browser.storage.local
    .get(["enabled", "disabledSites"])
    .then((data) => {
      const active = resolveState(data || {});
      reportState(active);
      if (!active) {
        lift(); // hide the curtain right away on opted-out sites
        return;
      }
      scheduleLift();
    })
    .catch(() => {
      scheduleLift();
    });

  // Answer live host/state queries from the popup.
  browser.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === "af-get-state") {
      return Promise.resolve({
        host: normalizeHost(location.hostname),
        active: currentActive
      });
    }
  });

  // Live toggle: if the user disables this site / turns the extension off while
  // the curtain is still up (slow page), lift now. One-directional — never
  // re-curtain an already-loaded page (a new curtain applies on next navigation).
  browser.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local") return;
    if (!changes.enabled && !changes.disabledSites) return;
    browser.storage.local
      .get(["enabled", "disabledSites"])
      .then((data) => {
        const active = resolveState(data || {});
        reportState(active);
        if (!active) lift();
      })
      .catch(() => {});
  });

  // Back/forward cache: a restored page does not re-run this script, so re-report
  // state to restore the per-tab badge and keep background/tab state fresh.
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    browser.storage.local
      .get(["enabled", "disabledSites"])
      .then((data) => {
        const active = resolveState(data || {});
        reportState(active);
        if (!active) lift();
      })
      .catch(() => {});
  });
})();
