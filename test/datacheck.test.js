'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { checkSavedData } = require('../src/datacheck');

const DAY = 864e5;
const NOW = Date.UTC(2026, 11, 14, 12);

// Stand-ins for the vault, report store and backup store, with switches to break each part.
function parts({ badTenant = false, badReport = false, unreadable = 0, backup = NOW - 2 * DAY, badBackup = false } = {}) {
  const tenants = [{ id: 'a', name: 'Contoso' }, { id: 'b', name: 'Fabrikam' }];
  const vault = {
    list: () => tenants,
    get: (id) => {
      if (badTenant && id === 'b') throw new Error('NOT_FOUND');
      return { id, accounts: id === 'a' ? [{}, {}] : [{}] };
    },
    openSnapshot: () => {
      if (badBackup) throw new Error('BACKUP_OTHER_COMPUTER');
      return { data: { tenants } };
    },
  };
  const metas = [
    { id: 'r3', tenantId: 'a', tenantName: 'Contoso', createdAt: NOW - DAY },
    { id: 'r2', tenantId: 'b', tenantName: 'Fabrikam', createdAt: NOW - 2 * DAY },
    { id: 'r1', tenantId: 'a', tenantName: 'Contoso', createdAt: NOW - 9 * DAY },
    ...Array.from({ length: unreadable }, (_, i) => ({ id: `u${i}`, unreadable: true, createdAt: 0 })),
  ];
  const opened = [];
  const reports = {
    list: () => metas,
    read: (id) => {
      opened.push(id);
      if (badReport && id === 'r2') throw new Error('REPORT_MISSING');
      return '<html>';
    },
    hasData: () => true,
    data: () => ({}),
  };
  const backups = { latest: () => (backup ? { file: 'b.thbackup', created: backup } : null), readBody: () => ({ snapshot: {} }) };
  return { d: { vault, reports, backups, backupDir: '/b', isWritable: () => true, now: NOW }, opened };
}

test('saved data check: everything opens', () => {
  const { d, opened } = parts();
  const r = checkSavedData(d);
  assert.equal(r.level, 'ok');
  assert.deepEqual(r.items.map((i) => i.text), ['2 tenants and 3 saved logins open.', "3 saved reports found, and each tenant's newest one opens.", 'The newest backup, from 12 Dec 2026, opens.']);
  assert.deepEqual(opened, ['r3', 'r2'], "only each tenant's newest report is opened");
});

test('saved data check: each kind of problem is named', () => {
  const r = checkSavedData(parts({ badTenant: true, badReport: true, unreadable: 2, badBackup: true }).d);
  assert.equal(r.level, 'bad');
  const text = r.items.map((i) => `${i.level}: ${i.text}`).join('\n');
  assert.match(text, /bad: 1 tenant couldn't be opened: Fabrikam/);
  assert.match(text, /bad: The newest report for Fabrikam couldn't be opened\. Run it again\./);
  assert.match(text, /warn: 2 older reports can't be opened/);
  assert.match(text, /bad: The newest backup couldn't be opened: it was made on another computer or Windows account\./);
});

test('saved data check: no backup, an old one, and folders that cannot be written to', () => {
  assert.match(checkSavedData(parts({ backup: 0 }).d).items.find((i) => i.what === 'Backups').text, /no backups yet/);
  const old = checkSavedData(parts({ backup: NOW - 20 * DAY }).d);
  assert.equal(old.level, 'warn');
  assert.match(old.items.find((i) => i.what === 'Backups').text, /over two weeks old/);
  const { d } = parts();
  const r = checkSavedData({ ...d, chosenDir: '/nas/backups', copyDir: '/onedrive', isWritable: () => false });
  assert.match(r.items.map((i) => i.text).join('\n'), /chosen in Settings, \/nas\/backups, can't be written to, so backups are going to \/b instead[\s\S]*second folder, \/onedrive/);
});
