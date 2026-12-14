'use strict';
// Checks GitHub for a newer TenantHop release and, when asked, downloads it.
// Only reads the public release list; nothing about you or your tenants is sent.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const REPO = 'obtusecoder/tenanthop';
const LATEST_URL = `https://api.github.com/repos/${REPO}/releases/latest`;
// A small file attached to each release (from 1.5.6) listing its installers, sizes and
// SHA-256s. It's fetched from github.com itself, which, unlike GitHub's API, doesn't limit
// how often you can ask (the API allows 60 checks an hour per internet connection).
const MANIFEST_URL = `https://github.com/${REPO}/releases/latest/download/update.json`;
const RELEASES_PAGE = `https://github.com/${REPO}/releases/`;
const DOWNLOAD_PREFIX = `https://github.com/${REPO}/releases/download/`;
const MAX_DOWNLOAD = 500 * 1024 * 1024;

// "2.7.0" -> [2, 7, 0, null]; a test build "2.7.0-beta.1" -> [2, 7, 0, 'beta.1'].
function parseVersion(v) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.]+))?/.exec(String(v || '').trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3]), m[4] || null] : null;
}

// Test builds sort before their release (2.7.0-beta.1 < 2.7.0), and by their number
// (beta.2 > beta.1), so a test build is offered the finished version when it comes out.
function comparePre(a, b) {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  const pa = a.split('.');
  const pb = b.split('.');
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if (pa[i] === undefined) return -1;
    if (pb[i] === undefined) return 1;
    const na = /^\d+$/.test(pa[i]) ? Number(pa[i]) : null;
    const nb = /^\d+$/.test(pb[i]) ? Number(pb[i]) : null;
    if (na !== null && nb !== null) {
      if (na !== nb) return na > nb ? 1 : -1;
    } else if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
  }
  return 0;
}

// true when `latest` is a higher version than `current`
function isNewer(latest, current) {
  const a = parseVersion(latest);
  const b = parseVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return comparePre(a[3], b[3]) > 0;
}

// Only ever open links to this repo's release pages.
function isReleaseUrl(url) {
  return typeof url === 'string' && url.startsWith(RELEASES_PAGE);
}

/**
 * Which file from the release to install on this computer, or null if it has
 * to be done by hand (e.g. the .deb, which needs sudo).
 * @returns {null | {kind: 'nsis'|'appimage', name, url, size, sha256}}
 */
function pickAsset(assets, platform, { appImage } = {}) {
  const list = Array.isArray(assets) ? assets : [];
  let pattern = null;
  let kind = null;
  if (platform === 'win32') {
    pattern = /^TenantHop-Setup-[\d.]+(-[0-9A-Za-z.]+)?\.exe$/;
    kind = 'nsis';
  } else if (platform === 'linux' && appImage) {
    pattern = /^TenantHop-[\d.]+(-[0-9A-Za-z.]+)?-(x86_64|x64|amd64)\.AppImage$/;
    kind = 'appimage';
  }
  if (!pattern) return null;
  const a = list.find((x) => pattern.test(x.name || ''));
  if (!a || typeof a.url !== 'string' || !a.url.startsWith(DOWNLOAD_PREFIX)) return null;
  if (!(a.size > 0 && a.size < MAX_DOWNLOAD)) return null;
  const m = /^sha256:([0-9a-f]{64})$/i.exec(a.digest || '');
  return { kind, name: a.name, url: a.url, size: a.size, sha256: m ? m[1].toLowerCase() : null };
}

/**
 * @param {string} current  the running version
 * @param {Function} fetchFn  fetch-compatible function (Electron's net.fetch in the app)
 * @returns {Promise<null | {version, url, assets}>}
 */
async function checkLatest(current, fetchFn) {
  const fromManifest = await checkManifest(current, fetchFn).catch(() => undefined);
  if (fromManifest !== undefined) return fromManifest;
  return checkApi(current, fetchFn);
}

// The release's update.json. undefined = not usable (older release, odd answer): ask the API.
async function checkManifest(current, fetchFn) {
  const res = await fetchFn(MANIFEST_URL, { cache: 'no-store', headers: { 'User-Agent': 'TenantHop', 'Cache-Control': 'no-cache' } });
  if (!res.ok) return undefined;
  const body = await res.json();
  if (!body || typeof body !== 'object' || !parseVersion(body.version) || !Array.isArray(body.files)) return undefined;
  const version = String(body.version).replace(/^v/, '');
  if (!isNewer(version, current)) return null;
  const assets = body.files
    .filter((f) => f && /^[\w.-]{1,200}$/.test(String(f.name || '')) && /^[0-9a-f]{64}$/i.test(String(f.sha256 || '')))
    .map((f) => ({
      name: String(f.name),
      url: `${DOWNLOAD_PREFIX}v${version}/${String(f.name)}`,
      size: Number(f.size) || 0,
      digest: `sha256:${String(f.sha256).toLowerCase()}`,
    }));
  return { version, url: `${RELEASES_PAGE}tag/v${version}`, assets };
}

async function checkApi(current, fetchFn) {
  const res = await fetchFn(LATEST_URL, {
    // Always ask GitHub: never reuse a saved copy of an earlier answer.
    cache: 'no-store',
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'TenantHop', 'Cache-Control': 'no-cache' },
  });
  if (res.status === 404) return null; // no releases yet
  if (!res.ok) throw new Error('UPDATE_CHECK_FAILED'); // busy or rate-limited: try again later
  const body = await res.json();
  if (!body || body.draft || body.prerelease || !isNewer(body.tag_name, current)) return null;
  const url = isReleaseUrl(body.html_url) ? body.html_url : `${RELEASES_PAGE}latest`;
  const assets = (Array.isArray(body.assets) ? body.assets : []).map((a) => ({
    name: String(a.name || ''),
    url: String(a.browser_download_url || ''),
    size: Number(a.size) || 0,
    digest: String(a.digest || ''),
  }));
  return { version: String(body.tag_name).replace(/^v/, ''), url, assets };
}

/**
 * Downloads an asset to `dest`, reporting progress (0-100), and checks it:
 * the size must match, and when GitHub publishes a SHA-256 for the file, so must that.
 * A half-finished or mismatched download is deleted.
 */
async function downloadAsset(asset, dest, fetchFn, onProgress = () => {}) {
  const res = await fetchFn(asset.url, { headers: { 'User-Agent': 'TenantHop' } });
  if (!res.ok || !res.body) throw new Error('UPDATE_DOWNLOAD_FAILED');
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.part`;
  const out = fs.createWriteStream(tmp, { mode: 0o700 });
  const hash = crypto.createHash('sha256');
  let got = 0;
  let lastPct = -1;
  try {
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = Buffer.from(value);
      got += chunk.length;
      if (got > asset.size) throw new Error('UPDATE_DOWNLOAD_FAILED');
      hash.update(chunk);
      if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
      const pct = Math.floor((got / asset.size) * 100);
      if (pct !== lastPct) onProgress((lastPct = pct));
    }
    await new Promise((resolve, reject) => out.end((e) => (e ? reject(e) : resolve())));
    if (got !== asset.size) throw new Error('UPDATE_DOWNLOAD_FAILED');
    if (asset.sha256 && hash.digest('hex') !== asset.sha256) throw new Error('UPDATE_CHECKSUM_FAILED');
    fs.renameSync(tmp, dest);
    return dest;
  } catch (e) {
    out.destroy();
    try {
      fs.unlinkSync(tmp);
    } catch {
      /* already gone */
    }
    throw e;
  }
}

/**
 * Changelog entries to show after an update: everything newer than `from`, up to
 * and including `to`, newest first. `from` = null means "updated from an unknown
 * older version" (e.g. before TenantHop remembered its version), so just show `to`.
 */
function changesSince(changelog, from, to) {
  const list = Array.isArray(changelog) ? changelog : [];
  const picked = list.filter((e) =>
    from == null ? e.version === to : isNewer(e.version, from) && !isNewer(e.version, to)
  );
  return picked.sort((a, b) => (isNewer(a.version, b.version) ? -1 : 1));
}

module.exports = { isNewer, parseVersion, isReleaseUrl, checkLatest, pickAsset, downloadAsset, changesSince, RELEASES_PAGE };
