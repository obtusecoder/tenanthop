'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { Vault } = require('../src/vault');
const { lookupTenant, cleanDomain } = require('../src/lookup');
const { portalLinks, portalByKey } = require('../src/portals');

function fakeOS(secret = crypto.randomBytes(32)) {
  return {
    available: () => true,
    protect(buf) {
      const iv = crypto.randomBytes(12);
      const ci = crypto.createCipheriv('aes-256-gcm', secret, iv);
      const d = Buffer.concat([ci.update(buf), ci.final()]);
      return Buffer.concat([iv, ci.getAuthTag(), d]).toString('base64');
    },
    unprotect(s) {
      const b = Buffer.from(s, 'base64');
      const de = crypto.createDecipheriv('aes-256-gcm', secret, b.subarray(0, 12));
      de.setAuthTag(b.subarray(12, 28));
      return Buffer.concat([de.update(b.subarray(28)), de.final()]);
    },
  };
}
const newVault = () => {
  const v = new Vault({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'th12-')), os: fakeOS() });
  v.create();
  return v;
};
const GUID = '9f3c2a1e-77b0-4c1d-8a52-1e0f4d7b0a11';

test('lookup: tenant ID from the public sign-in information', async () => {
  let asked = '';
  const fetchOk = async (url) => {
    asked = url;
    return { ok: true, status: 200, json: async () => ({ issuer: `https://login.microsoftonline.com/${GUID.toUpperCase()}/v2.0`, tenant_region_scope: 'EU' }) };
  };
  assert.deepEqual(await lookupTenant('Contoso.com', fetchOk), { found: true, tenantId: GUID, domain: 'contoso.com', region: 'EU' });
  assert.equal(asked, 'https://login.microsoftonline.com/contoso.com/v2.0/.well-known/openid-configuration');
  // An email address or web address works too.
  assert.equal((await lookupTenant('admin@contoso.com', fetchOk)).domain, 'contoso.com');
  assert.equal((await lookupTenant('https://contoso.com/x', fetchOk)).domain, 'contoso.com');
  // Not a Microsoft 365 domain.
  assert.deepEqual(await lookupTenant('example.org', async () => ({ ok: false, status: 400 })), { found: false, domain: 'example.org' });
  // Odd answer from Microsoft.
  assert.equal((await lookupTenant('x.com', async () => ({ ok: true, status: 200, json: async () => ({ issuer: 'https://evil/' }) }))).found, false);
  await assert.rejects(lookupTenant('not a domain', fetchOk), /BAD_DOMAIN/);
  await assert.rejects(lookupTenant('a.com', async () => { throw new Error('offline'); }), /LOOKUP_FAILED/);
  await assert.rejects(lookupTenant('a.com', async () => ({ ok: false, status: 503 })), /LOOKUP_FAILED/);
  assert.equal(cleanDomain('../../etc'), null, 'no path tricks');
  assert.equal(cleanDomain('a.com/../x'), 'a.com');
});

test('tenant ID is saved, validated, exported and imported', () => {
  const v = newVault();
  const t = v.add({ name: 'Contoso', tenantId: GUID.toUpperCase() });
  assert.equal(v.get(t.id).tenantId, GUID);
  assert.equal(v.get(v.add({ name: 'Bad', tenantId: 'nope' }).id).tenantId, '');
  v.update(t.id, { notes: 'x' });
  assert.equal(v.get(t.id).tenantId, GUID, 'kept when other fields change');
  const w = newVault();
  w.import(v.exportCSV());
  assert.equal(w.list().find((x) => x.name === 'Contoso').tenantId, GUID);
  const x = newVault();
  x.import(v.exportEncrypted('long-enough'), { password: 'long-enough' });
  assert.equal(x.list().find((y) => y.name === 'Contoso').tenantId, GUID);
});

test('activity log: sessions, durations, dangling sessions, CSV, pruning', () => {
  const v = newVault();
  const t0 = Date.UTC(2026, 11, 1, 9, 0, 0);
  const a = v.activityStart('t1', 'Contoso', t0);
  v.activityEnd(a, t0 + 25 * 60000);
  assert.equal(v.activityEnd(a, t0 + 99 * 60000), false, 'ending twice does nothing');
  v.activityStart('t2', 'Fabrikam, "Ltd"', t0 + 3600e3); // never ended: the app crashed
  const c = v.activityStart('t1', 'Contoso', t0 + 7200e3); // left open
  v.closeDanglingActivity(new Set([c])); // b crashed, c still open
  const list = v.activityRecent({ now: t0 + 8000e3 });
  assert.deepEqual(list.map((e) => e.name), ['Contoso', 'Fabrikam, "Ltd"', 'Contoso'], 'newest first');
  assert.equal(list[2].durationMs, 25 * 60000);
  assert.equal(list[1].unknownEnd, true);
  assert.equal(list[0].unknownEnd, undefined);

  const csv = v.exportActivityCSV({ now: t0 + 8000e3 });
  assert.match(csv, /^Tenant,Opened \(UTC\),Closed \(UTC\),Minutes\r\n/);
  assert.match(csv, /Contoso,2026-12-01 09:00:00,2026-12-01 09:25:00,25\.0\r\n/);
  assert.match(csv, /"Fabrikam, ""Ltd""",2026-12-01 10:00:00,Unknown,\r\n/);
  assert.match(csv, /Still open/);

  // Entries over a year old are dropped.
  v.activityStart('t3', 'Old', t0);
  v.pruneActivity(t0 + 366 * 864e5);
  assert.equal(v.activityList().length, 0);

  // Survives locking and reopening (it's in the encrypted vault).
  v.activityStart('t1', 'Contoso', Date.now());
  const raw = fs.readFileSync(path.join(v.dir, 'vault.dat'), 'utf8');
  assert.ok(!raw.includes('Contoso'));
  v.clearActivity();
  assert.equal(v.activityList().length, 0);
});

test('admin centres have keys and the palette words', () => {
  const keys = portalLinks('x.onmicrosoft.com').map((p) => p.key);
  assert.deepEqual(keys, ['m365', 'exchange', 'entra', 'intune', 'defender', 'purview', 'teams', 'sharepoint', 'azure', 'myaccount']);
  assert.equal(portalByKey('sharepoint', 'x.onmicrosoft.com').url, 'https://x-admin.sharepoint.com/');
  assert.equal(portalByKey('nope'), null);
});
