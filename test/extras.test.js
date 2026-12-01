'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { portalLinks, sharePointAdminUrl } = require('../src/portals');
const { isNewer, isReleaseUrl, checkLatest } = require('../src/updates');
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
    { version: '1.1.0', url: 'https://github.com/obtusecoder/tenanthop/releases/tag/v1.1.0' }
  );
  assert.equal(await checkLatest('1.1.0', fake({ tag_name: 'v1.1.0' })), null, 'already up to date');
  assert.equal(await checkLatest('1.0.0', fake({ tag_name: 'v2.0.0', prerelease: true })), null, 'ignores pre-releases');
  assert.equal(await checkLatest('1.0.0', fake({}, false)), null, 'no releases yet');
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
