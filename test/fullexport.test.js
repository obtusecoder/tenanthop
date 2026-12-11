'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { Vault } = require('../src/vault');
const { ReportStore } = require('../src/report/store');
const { writeFull, readFull, isFullExport, mergeSettings, settingsForExport } = require('../src/fullexport');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'th-full-'));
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
function computer() {
  const dir = tmp();
  const vault = new Vault({ dir, os: fakeOS() });
  vault.create();
  const reports = new ReportStore(path.join(dir, 'reports'), () => vault.key);
  return { vault, reports, settings: JSON.parse(JSON.stringify(DEFAULTS)) };
}
const PW = 'correct horse battery';
// As in main.js: what a new install starts with.
const DEFAULTS = { theme: 'system', backupDir: null, autoLockMinutes: 15, idleCloseHours: 4, checkUpdates: true, bounds: null, reportKeep: 0, passwordDays: 90, weekly: { day: -1, mode: 'remind' } };

async function exportFrom(pc, file, prefs = {}) {
  const list = pc.reports.list();
  return writeFull(file, { password: PW, appVersion: 'test', vault: pc.vault.fullData(), settings: pc.settings, prefs, reports: list.map((m) => pc.reports.rawParts(m.id)) });
}

// What main.js does on import (importFull), without the window.
async function importInto(pc, file, password = PW) {
  await readFull(file, password, () => {}); // checked in full first
  let merged = { idMap: {} };
  let prefs = {};
  let n = 0;
  await readFull(file, password, (part) => {
    if (part.t === 'vault') merged = pc.vault.mergeFull(part.data);
    else if (part.t === 'settings') mergeSettings(pc.settings, part.data, { defaults: DEFAULTS, folderExists: (d) => d === 'C:\\Backups' });
    else if (part.t === 'prefs') prefs = part.data;
    else if (part.t === 'report') {
      if (pc.reports.saveRaw({ ...part, meta: { ...part.meta, tenantId: merged.idMap[part.meta.tenantId] || part.meta.tenantId } })) n++;
    }
  });
  return { ...merged, reports: n, prefs };
}

function fillOld() {
  const pc = computer();
  const a = pc.vault.add({ name: 'Contoso', domain: 'contoso.com', tenantId: '9f3c2a1e-77b0-4c1d-8a52-1e0f4d7b0a11', accounts: [{ label: 'GA', email: 'admin@contoso.com', password: 'pw1' }, { label: 'Break-glass', email: 'bg@contoso.onmicrosoft.com', password: 'pw2' }], tags: ['Retail'], notes: 'Call Sam' });
  const b = pc.vault.add({ name: 'Fabrikam', email: 'it@fabrikam.com', password: 'pw3' });
  pc.vault.setAccepted(a.id, 'smtpAuth', 'Scanner in reception');
  pc.vault.remove(b.id); // in the bin
  pc.vault.activityStart(a.id, 'Contoso', Date.now() - 3600e3);
  pc.reports.save({ tenantId: a.id, tenantName: 'Contoso', html: '<p>report one</p>', summary: { score: 71 }, snapshot: { facts: { x: 1 } }, data: { v: 1, calls: { k: 'v' } } });
  pc.reports.save({ tenantId: a.id, tenantName: 'Contoso', html: '<p>report two</p>', summary: { score: 80 }, createdAt: Date.now() + 1 });
  pc.settings = { ...DEFAULTS, licencePrices: { 'Microsoft 365 Business Basic': 4.9 }, currency: '£', brand: { name: 'Northside IT' }, weekly: { day: 3, mode: 'auto', folder: 'D:\\Gone' }, backupDir: 'C:\\Backups', bounds: { x: 1, y: 2 }, lastVersion: '2.3.2', theme: 'dark', autoLockMinutes: 30, idleCloseHours: 8, reportKeep: 10 };
  return { pc, a };
}

test('full export: a reinstall gets back exactly where it was', async () => {
  const { pc: old, a } = fillOld();
  const file = path.join(tmp(), 'everything.tenanthop');
  const out = await exportFrom(old, file, { 'tenanthop.ovtab': 'renewals' });
  assert.equal(out.reports, 2);
  assert.ok(isFullExport(file));
  const raw = fs.readFileSync(file, 'utf8');
  for (const secret of ['admin@contoso.com', 'Contoso', 'report one', 'Northside IT', 'Scanner in reception']) assert.ok(!raw.includes(secret), `${secret} is encrypted`);

  const fresh = computer();
  const r = await importInto(fresh, file);
  assert.equal(r.added, 2);
  assert.equal(r.reports, 2);
  const t = fresh.vault.data.tenants.find((x) => x.name === 'Contoso');
  assert.equal(t.id, a.id, 'same tenant ID, so reports and Activity line up');
  assert.deepEqual(t.accounts.map((x) => [x.label, x.email, x.password]), [['GA', 'admin@contoso.com', 'pw1'], ['Break-glass', 'bg@contoso.onmicrosoft.com', 'pw2']]);
  assert.deepEqual(t.accounts.map((x) => x.id), old.vault.data.tenants.find((x) => x.id === a.id).accounts.map((x) => x.id), 'account IDs kept');
  assert.equal(t.accepted.smtpAuth.note, 'Scanner in reception');
  assert.ok(fresh.vault.data.tenants.find((x) => x.name === 'Fabrikam').deletedAt, 'still in the bin');
  assert.equal(fresh.vault.activityList().length, 1);
  const list = fresh.reports.list();
  assert.equal(list.length, 2);
  assert.ok(list.every((m) => m.tenantId === a.id));
  assert.match(fresh.reports.read(list.find((m) => m.summary.score === 71).id), /report one/);
  assert.deepEqual(fresh.reports.data(list.find((m) => m.summary.score === 71).id), { v: 1, calls: { k: 'v' } }, 'saved data kept, so it can be rebuilt');
  assert.deepEqual(fresh.reports.snapshot(list.find((m) => m.summary.score === 71).id), { facts: { x: 1 } });
  assert.deepEqual(fresh.settings.licencePrices, { 'Microsoft 365 Business Basic': 4.9 });
  assert.equal(fresh.settings.brand.name, 'Northside IT');
  assert.equal(fresh.settings.backupDir, 'C:\\Backups', 'folder that exists is used');
  assert.equal(fresh.settings.weekly.folder, '', "folder that doesn't exist is left out");
  assert.equal(fresh.settings.weekly.mode, 'auto');
  assert.equal(fresh.settings.bounds, null, 'window position stays behind');
  assert.deepEqual([fresh.settings.theme, fresh.settings.autoLockMinutes, fresh.settings.idleCloseHours, fresh.settings.reportKeep], ['dark', 30, 8, 10], 'choices replace a new install\'s defaults');
  assert.equal(r.prefs['tenanthop.ovtab'], 'renewals');

  // Importing again changes nothing and adds nothing twice.
  const again = await importInto(fresh, file);
  assert.equal(again.added, 0);
  assert.equal(again.reports, 0);
  assert.equal(fresh.vault.data.tenants.length, 2);
  assert.equal(fresh.vault.activityList().length, 1);
});

test('full export: import never overwrites what is already there', async () => {
  const { pc: old } = fillOld();
  const file = path.join(tmp(), 'e.tenanthop');
  await exportFrom(old, file);
  const here = computer();
  const mine = here.vault.add({ name: 'Contoso', domain: 'contoso.com', tenantId: '9f3c2a1e-77b0-4c1d-8a52-1e0f4d7b0a11', email: 'new-admin@contoso.com', password: 'mine', notes: 'Mine' });
  here.settings = { ...DEFAULTS, licencePrices: { 'Microsoft 365 Business Basic': 5.5 }, currency: '€', theme: 'light', autoLockMinutes: 5 };
  const r = await importInto(here, file);
  assert.equal(r.matched, 1, 'same Microsoft tenant: kept, not doubled');
  const t = here.vault.data.tenants.find((x) => x.id === mine.id);
  assert.equal(t.password, 'mine');
  assert.equal(t.notes, 'Mine');
  assert.equal(t.accepted.smtpAuth.note, 'Scanner in reception', 'accepted checks filled in');
  assert.ok(here.reports.list().every((m) => m.tenantId === mine.id), 'reports go to the tenant that was already here');
  assert.equal(here.settings.licencePrices['Microsoft 365 Business Basic'], 5.5);
  assert.equal(here.settings.currency, '€');
  assert.equal(here.settings.theme, 'light', 'a choice made here stays');
  assert.equal(here.settings.autoLockMinutes, 5);
  assert.equal(here.settings.idleCloseHours, 8, 'still at the default here, so the old choice is used');
});

test('full export: wrong password, damaged or cut-off files change nothing', async () => {
  const { pc: old } = fillOld();
  const dir = tmp();
  const file = path.join(dir, 'e.tenanthop');
  await exportFrom(old, file);
  const here = computer();
  await assert.rejects(importInto(here, file, 'wrong password!'), /WRONG_PASSWORD/);
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
  const cut = path.join(dir, 'cut.tenanthop');
  fs.writeFileSync(cut, lines.slice(0, -1).join('\n'));
  await assert.rejects(importInto(here, cut), /FULL_EXPORT_INCOMPLETE/);
  const swapped = path.join(dir, 'swapped.tenanthop');
  fs.writeFileSync(swapped, [lines[0], lines[2], lines[1], ...lines.slice(3)].join('\n'));
  await assert.rejects(importInto(here, swapped), /FULL_EXPORT_DAMAGED/);
  const changed = path.join(dir, 'changed.tenanthop');
  const bad = JSON.parse(lines[1]);
  bad.data = Buffer.from('x'.repeat(40)).toString('base64');
  fs.writeFileSync(changed, [lines[0], JSON.stringify(bad), ...lines.slice(2)].join('\n'));
  await assert.rejects(importInto(here, changed), /FULL_EXPORT_DAMAGED/);
  assert.equal(here.vault.data.tenants.length, 0);
  assert.equal(here.reports.list().length, 0);
  await assert.rejects(writeFull(path.join(dir, 'x'), { password: 'short', vault: {}, settings: {}, reports: [] }), /EXPORT_PASSWORD_SHORT/);
  assert.deepEqual(Object.keys(settingsForExport({ bounds: {}, lastVersion: 'x', currency: '£' })), ['currency']);
});

test('full export: To do marks come across without replacing ones made here', () => {
  const ours = { todo: { 'a|check|1': { m: 'done', at: 1 } } };
  const changed = mergeSettings(ours, { todo: { 'a|check|1': { m: 'ignored', at: 2 }, 'b|full|2': { m: 'later', at: 3, until: 9 } } });
  assert.deepEqual(changed, ['todo']);
  assert.deepEqual(ours.todo, { 'a|check|1': { m: 'done', at: 1 }, 'b|full|2': { m: 'later', at: 3, until: 9 } });
});
