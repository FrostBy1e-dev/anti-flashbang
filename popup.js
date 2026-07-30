const globalToggle = document.getElementById("globalToggle");
const siteToggle = document.getElementById("siteToggle");
const siteHostname = document.getElementById("siteHostname");
const siteLabel = document.getElementById("siteLabel");
const siteNote = document.getElementById("siteNote");
const siteList = document.getElementById("siteList");
const v2Notice = document.getElementById("v2Notice");
const clearListBtn = document.getElementById("clearListBtn");
const dismissNoticeBtn = document.getElementById("dismissNoticeBtn");

let hostname = "";

// The list entry excluding `host`, or "" if none. Returns the entry itself so
// an exact match can be told apart from a parent-domain match.
function matchingEntry(host, list) {
  for (const entry of list) {
    if (!entry) continue;
    if (host === entry || host.endsWith("." + entry)) return entry;
  }
  return "";
}

function renderList(container, hosts, emptyText, storageKey) {
  container.innerHTML = "";
  if (!hosts.length) {
    const empty = document.createElement("div");
    empty.className = "list-empty";
    empty.textContent = emptyText;
    container.appendChild(empty);
    return;
  }
  for (const host of hosts) {
    const item = document.createElement("div");
    item.className = "list-item";

    const span = document.createElement("span");
    span.textContent = host;

    const btn = document.createElement("button");
    btn.textContent = "×";
    btn.title = "Remove from excluded sites";
    btn.addEventListener("click", () => {
      chrome.storage.local.get(storageKey, (data) => {
        const list = (data[storageKey] || []).filter((h) => h !== host);
        chrome.storage.local.set({ [storageKey]: list });
      });
    });

    item.appendChild(span);
    item.appendChild(btn);
    container.appendChild(item);
  }
}

// Decide the per-site control's state, and say WHY when it's unavailable.
// Every disabled case here is one where flipping the checkbox would otherwise
// be a silent no-op that snaps back.
function siteControlState(enabled, disabledSites) {
  if (hostname === "") {
    return { on: false, usable: false, note: "No site here — open a normal web page to toggle." };
  }
  if (!enabled) {
    return { on: false, usable: false, note: "Disabled globally — re-enable above to toggle per-site." };
  }
  const entry = matchingEntry(hostname, disabledSites);
  if (entry && entry !== hostname) {
    return {
      on: false,
      usable: false,
      note: `Excluded via ${entry}. Remove that entry below to re-enable this subdomain.`
    };
  }
  return { on: !entry, usable: true, note: "" };
}

function refreshPopup() {
  chrome.storage.local.get(["enabled", "disabledSites", "showV2Notice"], (data) => {
    const enabled = data.enabled !== false;
    const disabledSites = data.disabledSites || [];

    globalToggle.checked = enabled;

    const state = siteControlState(enabled, disabledSites);
    siteToggle.checked = state.on;
    siteToggle.disabled = !state.usable;
    siteLabel.style.opacity = state.usable ? "1" : "0.5";
    siteNote.textContent = state.note;
    siteNote.hidden = state.note === "";

    // Retire the notice for good once the list is empty — otherwise the flag
    // lingers in storage and the banner reappears weeks later if the user adds
    // a new exclusion.
    if (data.showV2Notice && disabledSites.length === 0) {
      chrome.storage.local.set({ showV2Notice: false });
    }
    v2Notice.hidden = !data.showV2Notice || disabledSites.length === 0;

    renderList(siteList, disabledSites, "No sites excluded", "disabledSites");
  });
}

chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
  if (tabs.length && tabs[0].url) {
    try {
      hostname = new URL(tabs[0].url).hostname;
    } catch (_) {}
  }
  siteHostname.textContent = hostname || "(unknown)";
  refreshPopup();
});

globalToggle.addEventListener("change", () => {
  chrome.storage.local.set({ enabled: globalToggle.checked });
});

siteToggle.addEventListener("change", () => {
  if (hostname === "") return;
  chrome.storage.local.get(["enabled", "disabledSites"], (data) => {
    const enabled = data.enabled !== false;
    let disabled = data.disabledSites || [];
    // Re-check: the state could have changed between render and click.
    if (!siteControlState(enabled, disabled).usable) {
      refreshPopup();
      return;
    }
    if (siteToggle.checked) {
      disabled = disabled.filter((h) => h !== hostname);
    } else if (!disabled.includes(hostname)) {
      disabled.push(hostname);
    }
    chrome.storage.local.set({ disabledSites: disabled });
  });
});

clearListBtn.addEventListener("click", () => {
  chrome.storage.local.set({ disabledSites: [], showV2Notice: false });
});

dismissNoticeBtn.addEventListener("click", () => {
  chrome.storage.local.set({ showV2Notice: false });
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") return;
  if (changes.enabled || changes.disabledSites || changes.showV2Notice) {
    refreshPopup();
  }
});
