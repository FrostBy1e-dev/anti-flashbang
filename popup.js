const globalToggle = document.getElementById("globalToggle");
const siteToggle = document.getElementById("siteToggle");
const siteHostname = document.getElementById("siteHostname");
const siteLabel = document.getElementById("siteLabel");
const siteNote = document.getElementById("siteNote");
const siteList = document.getElementById("siteList");

let hostname = "";

function isHostMatched(host, list) {
  for (const entry of list) {
    if (host === entry || host.endsWith("." + entry)) return true;
  }
  return false;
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

function refreshPopup() {
  chrome.storage.local.get(["enabled", "disabledSites"], (data) => {
    const enabled = data.enabled !== false;
    const disabledSites = data.disabledSites || [];

    globalToggle.checked = enabled;

    const hasHostname = hostname !== "";
    const siteDisabled = hasHostname && isHostMatched(hostname, disabledSites);

    siteToggle.disabled = !enabled || !hasHostname;
    siteToggle.checked = hasHostname && !siteDisabled;
    siteLabel.style.opacity = (enabled && hasHostname) ? "1" : "0.5";

    siteNote.hidden = enabled;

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
  chrome.storage.local.get("disabledSites", (data) => {
    let disabled = data.disabledSites || [];
    if (siteToggle.checked) {
      disabled = disabled.filter((h) => h !== hostname);
    } else if (!disabled.includes(hostname)) {
      disabled.push(hostname);
    }
    chrome.storage.local.set({ disabledSites: disabled });
  });
});

chrome.storage.onChanged.addListener((changes) => {
  if (changes.enabled || changes.disabledSites) {
    refreshPopup();
  }
});
