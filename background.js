// Anti-Flashbang — storage seed, migration, toolbar badge, and icon menu.
// The curtain itself is declarative (manifest content_scripts.css), so there is
// no dynamic registration to manage here.

const BADGE_OFF_TEXT = "OFF";

// tabId -> { host, active }. Populated by content-script reports, so we never
// need the "tabs" permission to know what the toolbar icon should say.
const tabState = new Map();

// Mirror of the two storage keys, kept fresh so menu handlers can decide
// synchronously when the menu is shown.
let globalEnabled = true;
let disabledSites = [];

function readSettings(data) {
  globalEnabled = data.enabled !== false;
  disabledSites = Array.isArray(data.disabledSites) ? data.disabledSites : [];
}

chrome.storage.local.get(["enabled", "disabledSites"], readSettings);

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") return;
  if (!changes.enabled && !changes.disabledSites) return;
  chrome.storage.local.get(["enabled", "disabledSites"], readSettings);
});

// The list entry excluding `host`, or "" if none. Returns the entry itself so
// callers can tell an exact match from a parent-domain match.
function matchingEntry(host, list) {
  for (const entry of list) {
    if (!entry) continue;
    if (host === entry || host.endsWith("." + entry)) return entry;
  }
  return "";
}

// ---------------------------------------------------------------------------
// Install seed + update migration
// ---------------------------------------------------------------------------

function isBeforeV2(version) {
  const major = parseInt(String(version).split(".")[0], 10);
  return Number.isFinite(major) && major < 2;
}

chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason === "install") {
    await chrome.storage.local.set({ enabled: true, disabledSites: [] });
    return;
  }

  if (details.reason !== "update") return;

  const data = await chrome.storage.local.get(["disabledSites", "forcedSites"]);
  if (!Array.isArray(data.disabledSites)) {
    await chrome.storage.local.set({ disabledSites: [] });
  }
  // forcedSites was a v1.3/v1.4-only key, never shipped to AMO. Drop it.
  if ("forcedSites" in data) {
    await chrome.storage.local.remove("forcedSites");
  }

  // v2.0 changed the model: the curtain now lifts on load instead of darkening
  // the page permanently. Exclusions made to work around that old behavior are
  // not just obsolete — they actively restore the white flash on exactly the
  // sites the user visits most. Surface it in the popup. Never clear the list
  // for them; it's their data.
  const list = Array.isArray(data.disabledSites) ? data.disabledSites : [];
  if (isBeforeV2(details.previousVersion) && list.length > 0) {
    await chrome.storage.local.set({ showV2Notice: true });
  }
});

// ---------------------------------------------------------------------------
// Toolbar badge — reflects per-tab state so the icon answers "is this on?"
// without opening the popup.
// ---------------------------------------------------------------------------

chrome.browserAction.setBadgeBackgroundColor({ color: "#444" });
if (chrome.browserAction.setBadgeTextColor) {
  chrome.browserAction.setBadgeTextColor({ color: "#fff" });
}

function paintBadge(tabId, active) {
  chrome.browserAction.setBadgeText({ tabId, text: active ? "" : BADGE_OFF_TEXT });
  chrome.browserAction.setTitle({
    tabId,
    title: active
      ? "Anti-Flashbang — curtain on for this site"
      : "Anti-Flashbang — curtain off for this site"
  });
}

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!msg || msg.type !== "af-state") return;
  const tabId = sender.tab && sender.tab.id;
  if (tabId === undefined) return;
  tabState.set(tabId, { host: msg.host || "", active: !!msg.active });
  paintBadge(tabId, msg.active);
});

chrome.tabs.onRemoved.addListener((tabId) => {
  tabState.delete(tabId);
});

// ---------------------------------------------------------------------------
// Right-click the toolbar icon -> toggle this site. The review asked for an
// on/off control on the icon itself, not buried in the popup.
//
// Every state where a click would be a silent no-op is surfaced as a disabled
// entry that says why, rather than a live entry that does nothing.
// ---------------------------------------------------------------------------

const menus = typeof browser !== "undefined" && browser.menus;
const TOGGLE_ID = "af-toggle-site";

function menuStateFor(tab) {
  const state = tab && tabState.get(tab.id);
  if (!state || !state.host) {
    return { title: "Not available on this page", enabled: false };
  }
  if (!globalEnabled) {
    return { title: "Anti-Flashbang is off globally", enabled: false };
  }
  const entry = matchingEntry(state.host, disabledSites);
  if (entry && entry !== state.host) {
    // Removing state.host wouldn't touch the parent entry that's excluding it.
    return { title: `Excluded via ${entry} — open the popup`, enabled: false };
  }
  return {
    title: entry ? "Enable on this site" : "Disable on this site",
    enabled: true
  };
}

if (menus) {
  menus.removeAll().then(() => {
    menus.create({
      id: TOGGLE_ID,
      title: "Toggle on this site",
      contexts: ["browser_action"]
    });
  });

  // Retitle the entry to match the tab it was opened over.
  menus.onShown.addListener((info, tab) => {
    if (!info.menuIds.includes(TOGGLE_ID)) return;
    menus.update(TOGGLE_ID, menuStateFor(tab));
    menus.refresh();
  });

  menus.onClicked.addListener(async (info, tab) => {
    if (info.menuItemId !== TOGGLE_ID || !tab) return;
    if (!menuStateFor(tab).enabled) return;

    const state = tabState.get(tab.id);
    const data = await chrome.storage.local.get("disabledSites");
    const list = Array.isArray(data.disabledSites) ? data.disabledSites : [];

    if (list.includes(state.host)) {
      await chrome.storage.local.set({
        disabledSites: list.filter((h) => h !== state.host)
      });
    } else {
      list.push(state.host);
      await chrome.storage.local.set({ disabledSites: list });
    }
  });
}
