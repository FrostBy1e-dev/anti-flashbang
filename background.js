// Anti-Flashbang — storage seed + migration only.
// The curtain is declarative (manifest content_scripts.css), so there is no
// dynamic registration to manage here.

chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason === "install") {
    await chrome.storage.local.set({ enabled: true, disabledSites: [] });
  } else if (details.reason === "update") {
    const data = await chrome.storage.local.get(["disabledSites", "forcedSites"]);
    if (!Array.isArray(data.disabledSites)) {
      await chrome.storage.local.set({ disabledSites: [] });
    }
    // forcedSites was a v1.3/v1.4-only key, never shipped to AMO. Drop it.
    if ("forcedSites" in data) {
      await chrome.storage.local.remove("forcedSites");
    }
  }
});
