(function injectCurtain() {
  const style = document.createElement("style");
  style.id = "anti-flashbang-curtain";
  style.textContent = 'html{background-color:#1a1a1a!important}body{background-color:inherit!important}';
  (document.head || document.documentElement).appendChild(style);
})();

let curtainRemoved = false;

function removeCurtain() {
  if (curtainRemoved) return;
  curtainRemoved = true;
  const el = document.getElementById("anti-flashbang-curtain");
  if (el) el.remove();
}

chrome.storage.local.get("enabled", (data) => {
  if (data.enabled === false) {
    removeCurtain();
    return;
  }

  if (document.readyState === "complete") {
    removeCurtain();
  } else {
    window.addEventListener("load", removeCurtain, { once: true });
  }
});

chrome.storage.onChanged.addListener((changes) => {
  if (!changes.enabled) return;

  if (changes.enabled.newValue) {
    if (!curtainRemoved) return;
    if (document.readyState === "complete") return;

    curtainRemoved = false;
    const style = document.createElement("style");
    style.id = "anti-flashbang-curtain";
    style.textContent = 'html{background-color:#1a1a1a!important}body{background-color:inherit!important}';
    (document.head || document.documentElement).appendChild(style);

    window.addEventListener("load", removeCurtain, { once: true });
  } else {
    removeCurtain();
  }
});
