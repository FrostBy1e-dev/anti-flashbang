const OVERRIDE_ID = "anti-flashbang-override";
const OVERRIDE_CSS =
  "html{background-color:revert!important}" +
  "body{background-color:revert!important}";

function applyOverride() {
  if (document.getElementById(OVERRIDE_ID)) return;
  const style = document.createElement("style");
  style.id = OVERRIDE_ID;
  style.textContent = OVERRIDE_CSS;
  (document.head || document.documentElement).appendChild(style);
}

function removeOverride() {
  const el = document.getElementById(OVERRIDE_ID);
  if (el) el.remove();
}

chrome.storage.local.get("enabled", (data) => {
  if (data.enabled === false) applyOverride();
});

chrome.storage.onChanged.addListener((changes) => {
  if (!changes.enabled) return;
  if (changes.enabled.newValue === false) applyOverride();
  else removeOverride();
});
