const globalToggle = document.getElementById("globalToggle");
const siteToggle = document.getElementById("siteToggle");
const siteHostname = document.getElementById("siteHostname");
const siteLabel = document.getElementById("siteLabel");
const siteNote = document.getElementById("siteNote");
const siteList = document.getElementById("siteList");
const v2Notice = document.getElementById("v2Notice");
const v2NoticeText = document.getElementById("v2NoticeText");
const reenableBtn = document.getElementById("reenableBtn");
const clearListBtn = document.getElementById("clearListBtn");
const dismissNoticeBtn = document.getElementById("dismissNoticeBtn");

let hostname = "";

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
    btn.addEventListener("click", async () => {
      const data = await browser.storage.local.get(storageKey);
      const list = Array.isArray(data[storageKey]) ? data[storageKey] : [];
      await browser.storage.local.set({
        [storageKey]: list.filter((h) => h !== host)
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
  if (entry && normalizeHost(entry) !== hostname) {
    return {
      on: false,
      usable: false,
      note: `Excluded via ${entry}. Remove that entry below to re-enable this subdomain.`
    };
  }
  return { on: !entry, usable: true, note: "" };
}

function updateNotice(showV2Notice, enabled, disabledSites) {
  const hasExclusions = disabledSites.length > 0;
  const isGlobalOff = !enabled;

  // Retire the notice for good once neither condition remains — otherwise the
  // flag lingers in storage and the banner reappears later.
  if (showV2Notice && !hasExclusions && !isGlobalOff) {
    browser.storage.local.set({ showV2Notice: false });
  }

  const visible = Boolean(showV2Notice) && (hasExclusions || isGlobalOff);
  v2Notice.hidden = !visible;
  if (!visible) return;

  if (isGlobalOff && hasExclusions) {
    v2NoticeText.textContent =
      "The curtain now lifts once the page loads, so it no longer darkens pages after they're done. You can safely turn Anti-Flashbang back on and clear old exclusions — excluded sites will still flash white.";
  } else if (isGlobalOff) {
    v2NoticeText.textContent =
      "The curtain now lifts once the page loads, so it no longer darkens pages after they're done. If you turned it off to avoid dark pages, it's safe to turn back on.";
  } else {
    v2NoticeText.textContent =
      "The curtain now lifts once the page loads, so it no longer darkens pages after they're done. Sites you excluded to work around that are probably safe to un-exclude — and while they stay excluded, they'll still flash white.";
  }

  reenableBtn.hidden = !isGlobalOff;
  clearListBtn.hidden = !hasExclusions;
  dismissNoticeBtn.textContent = (isGlobalOff && hasExclusions)
    ? "Dismiss"
    : (hasExclusions ? "Keep it" : "Keep off");
}

async function refreshPopup() {
  const data = await browser.storage.local.get([
    "enabled",
    "disabledSites",
    "showV2Notice"
  ]);
  const enabled = data.enabled !== false;
  const disabledSites = Array.isArray(data.disabledSites) ? data.disabledSites : [];

  globalToggle.checked = enabled;

  const state = siteControlState(enabled, disabledSites);
  siteToggle.checked = state.on;
  siteToggle.disabled = !state.usable;
  siteLabel.style.opacity = state.usable ? "1" : "0.5";
  siteNote.textContent = state.note;
  siteNote.hidden = state.note === "";

  updateNotice(data.showV2Notice, enabled, disabledSites);
  renderList(siteList, disabledSites, "No sites excluded", "disabledSites");
}

// Hybrid host resolution: ask the live content script first, then fall back to
// tab.url for pre-existing or discarded tabs.
async function resolveCurrentHost() {
  const tabs = await browser.tabs.query({ active: true, currentWindow: true });
  const tab = tabs && tabs[0];
  if (!tab) return "";
  try {
    const state = await browser.tabs.sendMessage(
      tab.id,
      { type: "af-get-state" },
      { frameId: 0 }
    );
    if (state && state.host) return normalizeHost(state.host);
  } catch (_) {}
  return extractWebHost(tab.url);
}

resolveCurrentHost()
  .then((host) => {
    hostname = host;
    siteHostname.textContent = hostname || "(unknown)";
    return refreshPopup();
  })
  .catch(() => {
    hostname = "";
    siteHostname.textContent = "(unknown)";
    return refreshPopup();
  });

globalToggle.addEventListener("change", () => {
  browser.storage.local.set({ enabled: globalToggle.checked });
});

siteToggle.addEventListener("change", async () => {
  if (hostname === "") return;
  const data = await browser.storage.local.get(["enabled", "disabledSites"]);
  const enabled = data.enabled !== false;
  let disabled = Array.isArray(data.disabledSites) ? data.disabledSites : [];
  // Re-check: the state could have changed between render and click.
  if (!siteControlState(enabled, disabled).usable) {
    await refreshPopup();
    return;
  }
  if (siteToggle.checked) {
    disabled = disabled.filter((h) => normalizeHost(h) !== hostname);
  } else if (!disabled.some((h) => normalizeHost(h) === hostname)) {
    disabled.push(hostname);
  }
  await browser.storage.local.set({ disabledSites: disabled });
});

reenableBtn.addEventListener("click", async () => {
  const data = await browser.storage.local.get("disabledSites");
  const list = Array.isArray(data.disabledSites) ? data.disabledSites : [];
  const patch = list.length === 0
    ? { enabled: true, showV2Notice: false }
    : { enabled: true };
  await browser.storage.local.set(patch);
});

clearListBtn.addEventListener("click", async () => {
  const patch = globalToggle.checked
    ? { disabledSites: [], showV2Notice: false }
    : { disabledSites: [] };
  await browser.storage.local.set(patch);
});

dismissNoticeBtn.addEventListener("click", () => {
  browser.storage.local.set({ showV2Notice: false });
});

browser.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") return;
  if (changes.enabled || changes.disabledSites || changes.showV2Notice) {
    refreshPopup();
  }
});
