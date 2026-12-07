'use strict';
// Run with: npm test   (plain Node, no Electron needed)

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { Vault } = require('../src/vault');
const { Backups } = require('../src/backups');
const { parseCSV } = require('../src/csv');

// Stand-in for the operating system's key protection (DPAPI / keyring).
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

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'tenanthop-test-'));
}

const sample = {
  name: 'Contoso Ltd',
  domain: 'Contoso.onmicrosoft.com',
  email: 'admin@contoso.onmicrosoft.com',
  password: 'S3cret, "with" quotes\nand newline',
  tags: 'Retail; Priority',
  notes: 'Break-glass account. Call before changes.',
};

test('nothing is stored in plain text', () => {
  const dir = tmpDir();
  const v = new Vault({ dir, os: fakeOS() });
  v.create();
  v.add(sample);
  for (const f of fs.readdirSync(dir)) {
    const raw = fs.readFileSync(path.join(dir, f), 'utf8');
    assert.ok(!raw.includes('Contoso'), `${f} leaks the tenant name`);
    assert.ok(!raw.includes('S3cret'), `${f} leaks the password`);
  }
});

test('add, edit, list and reopen', () => {
  const dir = tmpDir();
  const osk = fakeOS();
  const v = new Vault({ dir, os: osk });
  v.create();
  const t = v.add(sample);
  assert.equal(t.password, undefined, 'list view must not include the password');
  assert.equal(t.hasPassword, true);
  assert.equal(t.domain, 'contoso.onmicrosoft.com');
  assert.deepEqual(t.tags, ['Retail', 'Priority']);

  v.update(t.id, { notes: 'changed', tags: ['A', 'a', 'B'] });
  const v2 = new Vault({ dir, os: osk });
  v2.unlock();
  const full = v2.get(t.id);
  assert.equal(full.password, sample.password);
  assert.equal(full.notes, 'changed');
  assert.deepEqual(full.tags, ['A', 'B']);
});

test('name is required and start URL must be https', () => {
  const v = new Vault({ dir: tmpDir(), os: fakeOS() });
  v.create();
  assert.throws(() => v.add({ name: '  ' }), /NAME_REQUIRED/);
  const t = v.add({ name: 'X', startUrl: 'javascript:alert(1)' });
  assert.equal(v.get(t.id).startUrl, '');
  const t2 = v.add({ name: 'Y', startUrl: 'https://entra.microsoft.com' });
  assert.equal(v.get(t2.id).startUrl, 'https://entra.microsoft.com/');
});

test('recycle bin: delete, restore, auto-purge after 30 days', () => {
  const v = new Vault({ dir: tmpDir(), os: fakeOS() });
  v.create();
  const a = v.add({ name: 'A' });
  const b = v.add({ name: 'B' });
  v.remove(a.id);
  assert.equal(v.list().length, 1);
  assert.equal(v.listDeleted().length, 1);
  v.restore(a.id);
  assert.equal(v.list().length, 2);
  v.remove(b.id);
  v.purgeExpired(Date.now() + 29 * 864e5);
  assert.equal(v.listDeleted().length, 1, 'still there after 29 days');
  v.purgeExpired(Date.now() + 31 * 864e5);
  assert.equal(v.listDeleted().length, 0, 'gone after 30 days');
});

test('app password: wrong password rejected, can be removed again', () => {
  const dir = tmpDir();
  const osk = fakeOS();
  const v = new Vault({ dir, os: osk });
  v.create();
  v.add({ name: 'A' });
  v.setAppPassword('correct horse');
  const v2 = new Vault({ dir, os: osk });
  assert.equal(v2.needsPassword(), true);
  assert.throws(() => v2.unlock('wrong'), /WRONG_PASSWORD/);
  v2.unlock('correct horse');
  assert.equal(v2.list().length, 1);
  assert.throws(() => v2.setAppPassword(null, 'nope'), /WRONG_PASSWORD/);
  v2.setAppPassword(null, 'correct horse');
  const v3 = new Vault({ dir, os: osk });
  assert.equal(v3.needsPassword(), false);
  v3.unlock();
  assert.equal(v3.list().length, 1);
});

test('vault from another machine is detected, not silently opened', () => {
  const dir = tmpDir();
  const v = new Vault({ dir, os: fakeOS() });
  v.create();
  const other = new Vault({ dir, os: fakeOS() });
  assert.throws(() => other.unlock());
});

test('encrypted export round-trips and skips duplicates', () => {
  const v = new Vault({ dir: tmpDir(), os: fakeOS() });
  v.create();
  v.add(sample);
  v.add({ name: 'Fabrikam', email: 'admin@fabrikam.com', password: 'p' });
  const file = v.exportEncrypted('export-pass-1');
  assert.ok(!file.includes('Contoso'));
  assert.throws(() => v.exportEncrypted('short'), /EXPORT_PASSWORD_SHORT/);

  const w = new Vault({ dir: tmpDir(), os: fakeOS() });
  w.create();
  assert.throws(() => w.import(file, { password: 'bad-password' }), /WRONG_PASSWORD/);
  assert.deepEqual(w.import(file, { password: 'export-pass-1' }), { added: 2, skipped: 0, updated: 0 });
  assert.deepEqual(w.import(file, { password: 'export-pass-1' }), { added: 0, skipped: 2, updated: 0 });
  const c = w.list().find((t) => t.name === 'Contoso Ltd');
  assert.equal(w.get(c.id).password, sample.password);
});

test('CSV export/import keeps tricky passwords intact', () => {
  const v = new Vault({ dir: tmpDir(), os: fakeOS() });
  v.create();
  v.add(sample);
  v.add({ name: '=HYPERLINK("x")', email: 'a@b.com', password: '-starts-with-dash' });
  const csv = v.exportCSV();
  assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`), 'formula in name is neutralised');

  const w = new Vault({ dir: tmpDir(), os: fakeOS() });
  w.create();
  assert.deepEqual(w.import(csv), { added: 2, skipped: 0, updated: 0 });
  const byName = Object.fromEntries(w.list().map((t) => [t.name, w.get(t.id)]));
  assert.equal(byName['Contoso Ltd'].password, sample.password);
  assert.equal(byName['=HYPERLINK("x")'].password, '-starts-with-dash');
  assert.deepEqual(byName['Contoso Ltd'].tags, ['Retail', 'Priority']);
});

test('CSV import understands common column names', () => {
  const v = new Vault({ dir: tmpDir(), os: fakeOS() });
  v.create();
  const csv = '﻿Tenant,Username,Password,Group\r\nNorthwind,admin@nw.com,pw1,Gold\r\n,,,\r\nWoodgrove,admin@wg.com,pw2,\r\n';
  assert.deepEqual(v.import(csv), { added: 2, skipped: 0, updated: 0 });
  assert.throws(() => v.import('a,b\n1,2'), /CSV_NO_HEADER/);
  assert.throws(() => v.import('{"hello":1}'), /UNKNOWN_FORMAT/);
});

test('CSV parser handles quotes and new lines', () => {
  assert.deepEqual(parseCSV('a,"b,c","d""e"\r\n"multi\nline",2,3'), [
    ['a', 'b,c', 'd"e'],
    ['multi\nline', '2', '3'],
  ]);
});

test('backups: first, weekly, keeps newest 6, restores', () => {
  const dir = tmpDir();
  const osk = fakeOS();
  const v = new Vault({ dir: path.join(dir, 'data'), os: osk });
  v.create();
  v.add({ name: 'Original' });
  const b = new Backups({ dir: path.join(dir, 'backups') });
  assert.equal(b.isDue(), true);
  const start = new Date('2026-01-01T09:00:00Z');
  for (let i = 0; i < 8; i++) {
    b.create(v.snapshot(), 'weekly', new Date(start.getTime() + i * 7 * 864e5));
  }
  const list = b.list();
  assert.equal(list.length, 6);
  assert.ok(list[0].created > list[5].created, 'newest first');
  assert.equal(b.isDue(list[0].created + 6 * 864e5), false);
  assert.equal(b.isDue(list[0].created + 7 * 864e5), true);

  const snap = b.read(list[0].file);
  v.add({ name: 'Added later' });
  v.writeSnapshot(snap);
  assert.equal(v.isUnlocked, false, 'restore locks the vault');
  v.unlock();
  assert.deepEqual(v.list().map((t) => t.name), ['Original']);
  assert.throws(() => b.read('../../etc/passwd'));
});

test('favourites and per-tenant passkeys are saved, exported and imported', () => {
  const v = new Vault({ dir: tmpDir(), os: fakeOS() });
  v.create();
  const a = v.add({ name: 'Starred', favourite: true, allowPasskeys: true });
  const b = v.add({ name: 'Plain' });
  assert.equal(v.get(a.id).favourite, true);
  assert.equal(v.get(a.id).allowPasskeys, true);
  assert.equal(v.get(b.id).favourite, false);
  v.update(a.id, { favourite: false }); // other fields untouched
  assert.equal(v.get(a.id).favourite, false);
  assert.equal(v.get(a.id).allowPasskeys, true);
  v.update(a.id, { favourite: true });

  const w = new Vault({ dir: tmpDir(), os: fakeOS() });
  w.create();
  w.import(v.exportCSV());
  const x = new Vault({ dir: tmpDir(), os: fakeOS() });
  x.create();
  x.import(v.exportEncrypted('long-enough'), { password: 'long-enough' });
  for (const vault of [w, x]) {
    const s = vault.list().find((t) => t.name === 'Starred');
    const p = vault.list().find((t) => t.name === 'Plain');
    assert.equal(s.favourite, true);
    assert.equal(s.allowPasskeys, true);
    assert.equal(p.favourite, false);
    assert.equal(p.allowPasskeys, false);
  }
});

test('a tenant can have other domains besides its main one', () => {
  const v = new Vault({ dir: tmpDir(), os: fakeOS() });
  v.create();
  const t = v.add({ name: 'Contoso', domain: 'contoso.com', otherDomains: ['Contoso.co.uk', ' https://contoso.ie/ ', 'contoso.com', 'contoso.co.uk', '', 'admin@fabrikam.com'] });
  assert.deepEqual(t.otherDomains, ['contoso.co.uk', 'contoso.ie', 'fabrikam.com'], 'cleaned, no repeats, main not repeated');
  // Changing something else keeps them; changing the main domain keeps them too.
  assert.deepEqual(v.update(t.id, { favourite: true }).otherDomains, ['contoso.co.uk', 'contoso.ie', 'fabrikam.com']);
  assert.deepEqual(v.update(t.id, { domain: 'contoso.co.uk' }).otherDomains, ['contoso.ie', 'fabrikam.com'], 'a domain that became the main one is not listed twice');
  assert.deepEqual(v.update(t.id, { otherDomains: [] }).otherDomains, []);
  // Older tenants (saved before other domains existed) simply have none.
  const old = v.add({ name: 'Old', domain: 'old.com' });
  delete v.find(old.id).otherDomains;
  assert.deepEqual(v.update(old.id, { notes: 'x' }).otherDomains, []);

  // Exports keep them.
  v.update(t.id, { otherDomains: ['contoso.ie', 'contoso.de'] });
  const csv = v.exportCSV();
  assert.match(csv, /contoso\.ie; contoso\.de/);
  const enc = v.exportEncrypted('a long password');
  for (const [text, opts] of [[csv, {}], [enc, { password: 'a long password' }]]) {
    const w = new Vault({ dir: tmpDir(), os: fakeOS() });
    w.create();
    w.import(text, opts);
    assert.deepEqual(w.list().find((x) => x.name === 'Contoso').otherDomains, ['contoso.ie', 'contoso.de']);
  }
});
