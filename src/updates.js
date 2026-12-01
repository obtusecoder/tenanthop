'use strict';
// Checks GitHub for a newer TenantHop release. Only reads the public release
// list; nothing about you or your tenants is sent.

const REPO = 'obtusecoder/tenanthop';
const LATEST_URL = `https://api.github.com/repos/${REPO}/releases/latest`;
const RELEASES_PAGE = `https://github.com/${REPO}/releases/`;

function parseVersion(v) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(v || '').trim());
  return m ? m.slice(1).map(Number) : null;
}

// true when `latest` is a higher version than `current`
function isNewer(latest, current) {
  const a = parseVersion(latest);
  const b = parseVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}

// Only ever open links to this repo's release pages.
function isReleaseUrl(url) {
  return typeof url === 'string' && url.startsWith(RELEASES_PAGE);
}

/**
 * @param {string} current  the running version
 * @param {Function} fetchFn  fetch-compatible function (Electron's net.fetch in the app)
 * @returns {Promise<null | {version: string, url: string}>}
 */
async function checkLatest(current, fetchFn) {
  const res = await fetchFn(LATEST_URL, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'TenantHop' },
  });
  if (!res.ok) return null; // e.g. no releases yet
  const body = await res.json();
  if (!body || body.draft || body.prerelease || !isNewer(body.tag_name, current)) return null;
  const url = isReleaseUrl(body.html_url) ? body.html_url : `${RELEASES_PAGE}latest`;
  return { version: String(body.tag_name).replace(/^v/, ''), url };
}

module.exports = { isNewer, parseVersion, isReleaseUrl, checkLatest, RELEASES_PAGE };
