// Anti-Flashbang — storage seed, migration, toolbar badge, and icon menu.
// The curtain itself is declarative (manifest content_scripts.css), so there is
// no dynamic registration to manage here.

const BADGE_OFF_TEXT = "OFF";

// Mirror of the two storage keys, kept fresh so menu handlers can decide
// synchronously when the menu is shown.
let globalEnabled = true;
let disabledSites = [];

function syncGlobalBadge() {
  browser.browserAction.setBadgeText({
    text: globalEnabled ? "" : BADGE_OFF_TEXT
  });
  browser.browserAction.setTitle({
    title: globalEnabled
      ? "Anti-Flashbang"
      : "Anti-Flashbang — disabled globally"
  });
}

function readSettings(data) {
  const settings = data || {};
  globalEnabled = settings.enabled !== false;
  disabledSites = Array.isArray(settings.disabledSites)
    ? settings.disabledSites
    : [];
  syncGlobalBadge();
}

browser.storage.local.get(["enabled", "disabledSites"]).then(readSettings).catch(() => {});

browser.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") return;
  if (!changes.enabled && !changes.disabledSites) return;
  browser.storage.local.get(["enabled", "disabledSites"]).then(readSettings).catch(() => {});
});

// ---------------------------------------------------------------------------
// Install seed + update migration
// ---------------------------------------------------------------------------

function needsV2Notice(version) {
  const str = String(version);
  if (str === "2.0") return true;
  const major = parseInt(str.split(".")[0], 10);
  return Number.isFinite(major) && major < 2;
}

browser.runtime.onInstalled.addListener(async (details) => {
  if (details.reason === "install") {
    await browser.storage.local.set({ enabled: true, disabledSites: [] });
    return;
  }

  if (details.reason !== "update") return;

  const data = await browser.storage.local.get([
    "enabled",
    "disabledSites",
    "forcedSites"
  ]);
  if (!Array.isArray(data.disabledSites)) {
    await browser.storage.local.set({ disabledSites: [] });
  }
  // forcedSites was a v1.3/v1.4-only key, never shipped to AMO. Drop it.
  if ("forcedSites" in data) {
    await browser.storage.local.remove("forcedSites");
  }

  // v2.0 changed the model: the curtain now lifts on load instead of darkening
  // the page permanently. Exclusions (or turning the add-on off) made to work
  // around 1.x are obsolete — surface a one-time notice in the popup. Also
  // cover upgrades from the broken 2.0 upload whose onInstalled threw. Never
  // modify user settings automatically.
  const list = Array.isArray(data.disabledSites) ? data.disabledSites : [];
  if (needsV2Notice(details.previousVersion) && (list.length > 0 || data.enabled === false)) {
    await browser.storage.local.set({ showV2Notice: true });
  }
});

// ---------------------------------------------------------------------------
// Toolbar badge — reflects per-tab and global state so the icon answers
// "is this on?" without opening the popup.
// ---------------------------------------------------------------------------

browser.browserAction.setBadgeBackgroundColor({ color: "#444" });
if (browser.browserAction.setBadgeTextColor) {
  browser.browserAction.setBadgeTextColor({ color: "#fff" });
}

function paintBadge(tabId, active) {
  // null clears the per-tab override so the global badge applies cleanly.
  browser.browserAction.setBadgeText({
    tabId,
    text: active ? null : BADGE_OFF_TEXT
  });
  browser.browserAction.setTitle({
    tabId,
    title: active
      ? "Anti-Flashbang — curtain on for this site"
      : "Anti-Flashbang — curtain off for this site"
  });
}

browser.runtime.onMessage.addListener((msg, sender) => {
  if (!msg || msg.type !== "af-state") return;
  const tabId = sender.tab && sender.tab.id;
  if (tabId === undefined) return;
  paintBadge(tabId, !!msg.active);
});

// ---------------------------------------------------------------------------
// Right-click the toolbar icon -> toggle this site.
//
// Every state where a click would be a silent no-op is surfaced as a disabled
// entry that says why, rather than a live entry that does nothing.
// ---------------------------------------------------------------------------

const menus = typeof browser !== "undefined" && browser.menus;
const TOGGLE_ID = "af-toggle-site";

function menuStateFor(tab) {
  const host = extractWebHost(tab && tab.url);
  if (!host) {
    return { title: "Not available on this page", enabled: false };
  }
  if (!globalEnabled) {
    return { title: "Anti-Flashbang is off globally", enabled: false };
  }
  const entry = matchingEntry(host, disabledSites);
  if (entry && normalizeHost(entry) !== host) {
    // Removing `host` wouldn't touch the parent entry that's excluding it.
    return { title: `Excluded via ${entry} — open the popup`, enabled: false };
  }
  return {
    title: entry ? `Enable on ${host}` : `Disable on ${host}`,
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
  }).catch(() => {});

  // Retitle the entry to match the tab it was opened over.
  menus.onShown.addListener((info, tab) => {
    if (!info.menuIds.includes(TOGGLE_ID)) return;
    menus.update(TOGGLE_ID, menuStateFor(tab));
    menus.refresh();
  });

  menus.onClicked.addListener(async (info, tab) => {
    if (info.menuItemId !== TOGGLE_ID || !tab) return;
    const host = extractWebHost(tab.url);
    if (!host) return;

    const data = await browser.storage.local.get(["enabled", "disabledSites"]);
    if (data.enabled === false) return;

    const list = Array.isArray(data.disabledSites) ? data.disabledSites : [];
    const entry = matchingEntry(host, list);
    if (entry && normalizeHost(entry) !== host) return;

    const nextList = entry
      ? list.filter((h) => normalizeHost(h) !== host)
      : [...list, host];
    await browser.storage.local.set({ disabledSites: nextList });
  });
}
