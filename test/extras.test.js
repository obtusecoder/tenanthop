'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { portalLinks, sharePointAdminUrl } = require('../src/portals');
const { isNewer, isReleaseUrl, checkLatest, pickAsset, downloadAsset, changesSince } = require('../src/updates');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { idleGroupsToClose } = require('../src/idle');

test('admin centre links', () => {
  assert.equal(sharePointAdminUrl('Contoso.onmicrosoft.com'), 'https://contoso-admin.sharepoint.com/');
  assert.equal(sharePointAdminUrl('contoso.com'), 'https://admin.microsoft.com/sharepoint');
  assert.equal(sharePointAdminUrl(''), 'https://admin.microsoft.com/sharepoint');
  for (const p of portalLinks('x.onmicrosoft.com')) assert.match(p.url, /^https:\/\//);
});

test('version comparison', () => {
  assert.equal(isNewer('v1.1.0', '1.0.2'), true);
  assert.equal(isNewer('1.0.10', '1.0.9'), true);
  assert.equal(isNewer('v2.0.0', '1.9.9'), true);
  assert.equal(isNewer('v1.0.2', '1.0.2'), false);
  assert.equal(isNewer('v1.0.1', '1.0.2'), false);
  assert.equal(isNewer('nonsense', '1.0.0'), false);
  // Test builds: before their release, after the one before it, in number order.
  assert.equal(isNewer('2.7.0', '2.7.0-beta.1'), true, 'a test build is offered the finished version');
  assert.equal(isNewer('2.7.0-beta.1', '2.7.0'), false);
  assert.equal(isNewer('2.7.0-beta.1', '2.6.4'), true);
  assert.equal(isNewer('2.7.0-beta.2', '2.7.0-beta.1'), true);
  assert.equal(isNewer('2.7.0-beta.10', '2.7.0-beta.9'), true);
  assert.equal(isNewer('2.7.0-beta.1', '2.7.0-beta.1'), false);
  assert.equal(isNewer('2.7.1', '2.7.0-beta.1'), true);
});

test('only this repo\'s release pages are ever opened', () => {
  assert.equal(isReleaseUrl('https://github.com/obtusecoder/tenanthop/releases/tag/v1.1.0'), true);
  assert.equal(isReleaseUrl('https://github.com/someone-else/tenanthop/releases/tag/v1.1.0'), false);
  assert.equal(isReleaseUrl('https://evil.example/'), false);
});

test('update check reads the latest release', async () => {
  const fake = (body, ok = true) => async () => ({ ok, json: async () => body });
  assert.deepEqual(
    await checkLatest('1.0.2', fake({ tag_name: 'v1.1.0', html_url: 'https://github.com/obtusecoder/tenanthop/releases/tag/v1.1.0' })),
    { version: '1.1.0', url: 'https://github.com/obtusecoder/tenanthop/releases/tag/v1.1.0', assets: [] }
  );
  assert.equal(await checkLatest('1.1.0', fake({ tag_name: 'v1.1.0' })), null, 'already up to date');
  assert.equal(await checkLatest('1.0.0', fake({ tag_name: 'v2.0.0', prerelease: true })), null, 'ignores pre-releases');
  assert.equal(await checkLatest('1.0.0', async () => ({ ok: false, status: 404 })), null, 'no releases yet');
  await assert.rejects(checkLatest('1.0.0', async () => ({ ok: false, status: 403 })), /UPDATE_CHECK_FAILED/, 'rate-limited counts as a failed check, so it is retried');
  await assert.rejects(checkLatest('1.0.0', async () => ({ ok: false, status: 503 })), /UPDATE_CHECK_FAILED/);
  let opts = null;
  await checkLatest('1.0.0', async (_u, o) => ((opts = o), { ok: false, status: 404 }));
  assert.equal(opts.cache, 'no-store', 'never uses a cached answer');
  const odd = await checkLatest('1.0.0', fake({ tag_name: 'v1.2.0', html_url: 'https://evil.example/' }));
  assert.equal(odd.url, 'https://github.com/obtusecoder/tenanthop/releases/latest', 'odd link replaced with the real page');
});

test('idle tabs: a tenant closes only when all its tabs are unused', () => {
  const H = 3600e3;
  const now = 10 * H;
  const tabs = [
    { id: 't1', partition: 'A', lastUsed: now - 5 * H },
    { id: 't2', partition: 'A', lastUsed: now - 1 * H }, // pop-out tab still in use keeps A open
    { id: 't3', partition: 'B', lastUsed: now - 5 * H },
    { id: 't4', partition: 'B', lastUsed: now - 4.5 * H },
    { id: 't5', partition: 'C', lastUsed: now - 0.5 * H },
  ];
  assert.deepEqual(idleGroupsToClose(tabs, 4, now), ['B']);
  assert.deepEqual(idleGroupsToClose(tabs, 0, now), [], '"Never" closes nothing');
  assert.deepEqual(idleGroupsToClose(tabs, 1.5, now).sort(), ['B']);
  assert.deepEqual(idleGroupsToClose(tabs, 1, now).sort(), ['A', 'B'], 'exactly 1 hour counts as idle');
  assert.deepEqual(idleGroupsToClose(tabs, 0.25, now).sort(), ['A', 'B', 'C']);
});

const DL = 'https://github.com/obtusecoder/tenanthop/releases/download/v1.1.1/';
const releaseAssets = [
  { name: 'TenantHop-Setup-1.1.1.exe', url: DL + 'TenantHop-Setup-1.1.1.exe', size: 1000, digest: 'sha256:' + 'a'.repeat(64) },
  { name: 'TenantHop-1.1.1-x86_64.AppImage', url: DL + 'TenantHop-1.1.1-x86_64.AppImage', size: 2000, digest: '' },
  { name: 'TenantHop-1.1.1-amd64.deb', url: DL + 'TenantHop-1.1.1-amd64.deb', size: 900, digest: '' },
];

test('update: picks the right file for this computer', () => {
  const win = pickAsset(releaseAssets, 'win32');
  assert.equal(win.kind, 'nsis');
  assert.equal(win.name, 'TenantHop-Setup-1.1.1.exe');
  assert.equal(win.sha256, 'a'.repeat(64));
  assert.equal(pickAsset(releaseAssets, 'linux', { appImage: '/home/me/TenantHop.AppImage' }).kind, 'appimage');
  assert.equal(pickAsset(releaseAssets, 'linux', {}), null, '.deb installs need sudo: open the page instead');
  assert.equal(pickAsset([], 'win32'), null);
  // Files hosted anywhere other than this repo's releases are refused.
  assert.equal(pickAsset([{ ...releaseAssets[0], url: 'https://evil.example/TenantHop-Setup-1.1.1.exe' }], 'win32'), null);
  assert.equal(pickAsset([{ ...releaseAssets[0], url: 'https://github.com/someone/tenanthop/releases/download/x/TenantHop-Setup-1.1.1.exe' }], 'win32'), null);
});

function streamOf(buf, chunk = 7) {
  let i = 0;
  return new ReadableStream({
    pull(c) {
      if (i >= buf.length) return c.close();
      c.enqueue(new Uint8Array(buf.subarray(i, (i += chunk))));
    },
  });
}

test('update: download is checked for size and fingerprint', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'th-upd-'));
  const data = crypto.randomBytes(1000);
  const good = { url: DL + 'x.exe', size: 1000, sha256: crypto.createHash('sha256').update(data).digest('hex') };
  const fetchOk = async () => ({ ok: true, body: streamOf(data) });
  const seen = [];
  const out = await downloadAsset(good, path.join(dir, 'a.exe'), fetchOk, (p) => seen.push(p));
  assert.deepEqual(fs.readFileSync(out), data);
  assert.equal(seen[seen.length - 1], 100);

  // Tampered file: fingerprint mismatch, nothing left behind.
  await assert.rejects(downloadAsset({ ...good, sha256: 'b'.repeat(64) }, path.join(dir, 'b.exe'), fetchOk), /UPDATE_CHECKSUM_FAILED/);
  assert.equal(fs.existsSync(path.join(dir, 'b.exe')) || fs.existsSync(path.join(dir, 'b.exe.part')), false);
  // Cut-off download.
  await assert.rejects(downloadAsset({ ...good, size: 1200 }, path.join(dir, 'c.exe'), fetchOk), /UPDATE_DOWNLOAD_FAILED/);
  // Larger than promised.
  await assert.rejects(downloadAsset({ ...good, size: 500 }, path.join(dir, 'd.exe'), fetchOk), /UPDATE_DOWNLOAD_FAILED/);
  // Server error.
  await assert.rejects(downloadAsset(good, path.join(dir, 'e.exe'), async () => ({ ok: false })), /UPDATE_DOWNLOAD_FAILED/);
  assert.deepEqual(fs.readdirSync(dir), ['a.exe']);
});

test("what's new: shows the versions you skipped, newest first", () => {
  const log = [{ version: '1.2.0' }, { version: '1.1.4' }, { version: '1.1.3' }, { version: '1.1.2' }];
  const v = (list) => list.map((e) => e.version);
  assert.deepEqual(v(changesSince(log, '1.1.3', '1.1.4')), ['1.1.4']);
  assert.deepEqual(v(changesSince(log, '1.1.2', '1.2.0')), ['1.2.0', '1.1.4', '1.1.3']);
  assert.deepEqual(v(changesSince(log, null, '1.1.4')), ['1.1.4'], 'unknown previous version: just this one');
  assert.deepEqual(v(changesSince(log, '1.1.4', '1.1.4')), []);
});

test('changelog has an entry for the current version, newest first', () => {
  const log = require('../src/changelog.json');
  const { version } = require('../package.json');
  assert.ok(log.some((e) => e.version === version), `add an entry for ${version} to src/changelog.json`);
  assert.ok(!isNewer(version, log[0].version), 'the newest changelog entry must not be older than package.json');
  for (const e of log) assert.ok(Array.isArray(e.changes) && e.changes.length, `${e.version} needs at least one change`);
  for (let i = 1; i < log.length; i++) assert.ok(isNewer(log[i - 1].version, log[i].version), 'keep newest first');
});

test("update check reads the release's update.json first, and only asks GitHub's API without one", async () => {
  const sha = 'a'.repeat(64);
  const manifest = { version: '1.6.0', files: [{ name: 'TenantHop-Setup-1.6.0.exe', size: 1234, sha256: sha }, { name: '../evil.exe', size: 1, sha256: sha }] };
  const asked = [];
  const fetchFn = (answers) => async (url) => {
    asked.push(url);
    const a = answers[url.includes('api.github.com') ? 'api' : 'manifest'];
    return typeof a === 'number' ? { ok: false, status: a } : { ok: true, json: async () => a };
  };
  const r = await checkLatest('1.5.5', fetchFn({ manifest, api: 500 }));
  assert.deepEqual(r, {
    version: '1.6.0',
    url: 'https://github.com/obtusecoder/tenanthop/releases/tag/v1.6.0',
    assets: [{ name: 'TenantHop-Setup-1.6.0.exe', url: 'https://github.com/obtusecoder/tenanthop/releases/download/v1.6.0/TenantHop-Setup-1.6.0.exe', size: 1234, digest: `sha256:${sha}` }],
  });
  assert.ok(asked.every((u) => !u.includes('api.github.com')), 'the API is not asked at all');
  assert.equal(pickAsset(r.assets, 'win32').sha256, sha, 'the installer is checked against the SHA-256');

  asked.length = 0;
  assert.equal(await checkLatest('1.6.0', fetchFn({ manifest, api: 500 })), null, 'up to date');
  assert.equal(asked.length, 1);

  // A release without update.json (1.5.5 and older): the API answers.
  const viaApi = await checkLatest('1.5.0', fetchFn({ manifest: 404, api: { tag_name: 'v1.5.5', html_url: 'https://github.com/obtusecoder/tenanthop/releases/tag/v1.5.5', assets: [] } }));
  assert.equal(viaApi.version, '1.5.5');
  await assert.rejects(checkLatest('1.5.0', fetchFn({ manifest: 404, api: 403 })), /UPDATE_CHECK_FAILED/);
  // Nonsense in update.json is ignored, not trusted.
  const junk = await checkLatest('1.5.0', fetchFn({ manifest: { version: 'x', files: 'y' }, api: { tag_name: 'v1.5.5', assets: [] } }));
  assert.equal(junk.version, '1.5.5');
});

test('the window compares versions the same way, test builds included', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'src', 'renderer', 'core.js'), 'utf8');
  const body = src.slice(src.indexOf('function isNewerVersion('), src.indexOf('\n}\n', src.indexOf('function isNewerVersion(')) + 2);
  const isNewerVersion = new Function(`${body}; return isNewerVersion;`)();
  const cases = [['2.7.0', '2.7.0-beta.1'], ['2.7.0-beta.1', '2.7.0'], ['2.7.0-beta.1', '2.6.4'], ['2.7.0-beta.2', '2.7.0-beta.1'], ['2.7.0-beta.10', '2.7.0-beta.9'], ['2.7.0-beta.1', '2.7.0-beta.1'], ['1.0.10', '1.0.9'], ['1.0.2', '1.0.2'], ['2.6.4', '2.7.0-beta.1']];
  for (const [a, b] of cases) assert.equal(isNewerVersion(a, b), isNewer(a, b), `${a} vs ${b}`);
});

test('a test build\'s installers are recognised too', () => {
  const asset = (name) => ({ name, url: `https://github.com/obtusecoder/tenanthop/releases/download/v2.7.0-beta.1/${name}`, size: 1000, digest: `sha256:${'a'.repeat(64)}` });
  assert.ok(pickAsset([asset('TenantHop-Setup-2.7.0-beta.1.exe')], 'win32'));
  assert.ok(pickAsset([asset('TenantHop-2.7.0-beta.1-x86_64.AppImage')], 'linux', { appImage: true }));
  assert.equal(pickAsset([asset('TenantHop-Setup-2.7.0-beta.1.exe.blockmap')], 'win32'), null);
});
