// Anti-Flashbang — shared host normalization and matching helpers.

function normalizeHost(host) {
  return typeof host === "string" ? host.trim().toLowerCase() : "";
}

// The list entry excluding `host`, or "" if none. Returns the raw entry so
// callers can distinguish an exact match from a parent-domain match.
function matchingEntry(host, list) {
  const h = normalizeHost(host);
  if (!h || !Array.isArray(list)) return "";
  for (const entry of list) {
    if (typeof entry !== "string") continue;
    const e = normalizeHost(entry);
    if (!e) continue;
    if (h === e || h.endsWith("." + e)) return entry;
  }
  return "";
}

function isHostMatched(host, list) {
  return matchingEntry(host, list) !== "";
}

const RESTRICTED_MOZILLA_HOSTS = new Set([
  "accounts-static.cdn.mozilla.net",
  "accounts.firefox.com",
  "addons.cdn.mozilla.net",
  "addons.mozilla.org",
  "api.accounts.firefox.com",
  "content.cdn.mozilla.net",
  "discovery.addons.mozilla.org",
  "install.mozilla.org",
  "oauth.accounts.firefox.com",
  "profile.accounts.firefox.com",
  "support.mozilla.org",
  "sync.services.mozilla.com"
]);

function extractWebHost(url) {
  if (typeof url !== "string" || !url) return "";
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    const host = normalizeHost(u.hostname);
    if (!host || RESTRICTED_MOZILLA_HOSTS.has(host)) return "";
    return host;
  } catch (_) {
    return "";
  }
}
