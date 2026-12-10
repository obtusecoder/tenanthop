'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const c = require('../src/crypto');
const { Vault } = require('../src/vault');
const { Backups } = require('../src/backups');
const { ReportStore } = require('../src/report/store');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'th-bk-'));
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

test('backups: everything is kept, and what was deleted can be brought back', () => {
  const dir = tmp();
  const vault = new Vault({ dir, os: fakeOS() });
  vault.create();
  const reports = new ReportStore(path.join(dir, 'reports'), () => vault.key);
  const a = vault.add({ name: 'Contoso', email: 'admin@contoso.com', password: 'pw1' });
  const b = vault.add({ name: 'Fabrikam', email: 'it@fabrikam.com', password: 'pw2' });
  vault.setAccepted(a.id, 'smtpAuth', 'Scanner');
  vault.activityStart(a.id, 'Contoso', Date.now() - 1000);
  const r1 = reports.save({ tenantId: b.id, tenantName: 'Fabrikam', html: '<p>fab</p>', summary: { score: 50 }, data: { v: 1, calls: {} } });

  const bk = new Backups({ dir: path.join(dir, 'Backups') });
  const settings = { licencePrices: { Basic: 4.9 }, theme: 'dark' };
  bk.create(vault.snapshot(), 'weekly', new Date(), { settings: c.encryptJSON(settings, vault.key) });
  assert.equal(bk.syncReports(path.join(dir, 'reports')), 3, 'report, its details and its data copied');
  assert.equal(bk.syncReports(path.join(dir, 'reports')), 0, 'nothing copied twice');
  const copy = path.join(dir, 'OneDrive');
  bk.mirror(copy);
  assert.equal(new Backups({ dir: copy }).list().length, 1);
  assert.deepEqual(new Backups({ dir: copy }).reportIds(), [r1.id]);

  // Someone deletes a tenant for good, a report, an accepted check and Activity.
  vault.purge(b.id);
  reports.remove(r1.id);
  vault.setAccepted(a.id, 'smtpAuth', null);
  vault.data.activity = [];
  bk.syncReports(path.join(dir, 'reports'));
  assert.deepEqual(bk.reportIds(), [r1.id], 'a deleted report stays in the backup');

  const file = bk.list()[0].file;
  const body = bk.readBody(file);
  const { data, key } = vault.openSnapshot(body.snapshot);
  assert.equal(data.tenants.length, 2);
  assert.deepEqual(c.decryptJSON(body.settings, key), settings, 'settings are in the backup, encrypted');
  assert.ok(!fs.readFileSync(path.join(bk.dir, file), 'utf8').includes('Basic'), 'not readable on disk');

  // Bring back only the tenants and reports: accepted checks and Activity stay as they are now.
  const r = vault.mergeFull(data, Date.now(), { tenants: true, accepted: false, activity: false });
  assert.equal(r.added, 1);
  assert.ok(vault.data.tenants.find((t) => t.name === 'Fabrikam' && t.password === 'pw2'));
  assert.ok(!(vault.data.tenants.find((t) => t.id === a.id).accepted || {}).smtpAuth, 'accepted not brought back when not chosen');
  assert.equal(vault.activityList().length, 0);
  const from = new ReportStore(bk.reportsDir, () => key);
  assert.ok(reports.saveRaw(from.rawParts(r1.id)));
  assert.match(reports.read(r1.id), /fab/);
  // Then the accepted checks and Activity too.
  vault.mergeFull(data, Date.now(), { tenants: false, accepted: true, activity: true });
  assert.equal(vault.data.tenants.find((t) => t.id === a.id).accepted.smtpAuth.note, 'Scanner');
  assert.equal(vault.activityList().length, 1);

  // A backup from another computer can't be opened here.
  const other = new Vault({ dir: tmp(), os: fakeOS() });
  assert.throws(() => other.openSnapshot(body.snapshot), /BACKUP_OTHER_COMPUTER/);
});
