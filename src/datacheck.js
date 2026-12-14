'use strict';
// Checks that TenantHop's saved data still opens: tenants and their logins, saved reports, and
// backups. Run once after an update (shown with What's new), and from Settings at any time.
// Nothing is changed. Each item is { what, level: 'ok'|'warn'|'bad', text }.

const { plural } = require('./words');

const DAY = 864e5;
// Why a backup or report didn't open, in words.
const WHY = {
  BACKUP_NEEDS_PASSWORD: 'it was made when TenantHop had a different password',
  BACKUP_OTHER_COMPUTER: 'it was made on another computer or Windows account',
  CORRUPT_DATA: 'the file is damaged',
  REPORT_MISSING: 'the file is missing',
};
const why = (e) => WHY[e && e.message] || (e && e.message) || 'unknown error';
const day = (t) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

/**
 * @param {object} d
 * @param {object} d.vault        unlocked vault: list(), get(id), openSnapshot(snap)
 * @param {object} d.reports      report store: list(), read(id), hasData(id), data(id)
 * @param {object} d.backups      backup store, already pointed at the folder in use: latest(), readBody(file)
 * @param {string} d.backupDir    the folder backups go to now
 * @param {string} [d.chosenDir]  the backup folder chosen in Settings, if any
 * @param {string} [d.copyDir]    the second folder backups are copied to, if any
 * @param {(dir: string) => boolean} d.isWritable
 * @param {number} [d.now]
 */
function checkSavedData(d) {
  const now = d.now || Date.now();
  const items = [];
  const add = (what, level, text) => items.push({ what, level, text });

  // ---- tenants and logins
  try {
    const list = d.vault.list();
    let logins = 0;
    const bad = [];
    for (const t of list) {
      try {
        logins += (d.vault.get(t.id).accounts || []).length;
      } catch {
        bad.push(t.name);
      }
    }
    if (bad.length) add('Tenants', 'bad', `${plural(bad.length, 'tenant')} couldn't be opened: ${bad.slice(0, 5).join(', ')}${bad.length > 5 ? '…' : ''}. Bring them back from a backup in Settings, Backups.`);
    else add('Tenants', 'ok', `${plural(list.length, 'tenant')} and ${plural(logins, 'saved login')} open.`);
  } catch (e) {
    add('Tenants', 'bad', `The saved tenants couldn't be read: ${why(e)}.`);
  }

  // ---- saved reports: every tenant's newest one is opened in full
  try {
    const list = d.reports.list();
    const unreadable = list.filter((m) => m.unreadable);
    const newest = new Map();
    for (const m of list) if (!m.unreadable && !newest.has(m.tenantId)) newest.set(m.tenantId, m);
    const failed = [];
    for (const m of newest.values()) {
      try {
        d.reports.read(m.id);
        if (d.reports.hasData(m.id) && !d.reports.data(m.id)) throw new Error('data');
      } catch {
        failed.push(m.tenantName || 'Unknown tenant');
      }
    }
    if (failed.length) add('Reports', 'bad', `The newest report for ${failed.slice(0, 5).join(', ')}${failed.length > 5 ? '…' : ''} couldn't be opened. Run ${failed.length === 1 ? 'it' : 'them'} again.`);
    else if (!list.length) add('Reports', 'ok', 'No saved reports yet.');
    else add('Reports', 'ok', `${plural(list.length - unreadable.length, 'saved report')} found, and each tenant's newest one opens.`);
    if (unreadable.length) add('Reports', 'warn', `${plural(unreadable.length, 'older report')} can't be opened, because ${unreadable.length === 1 ? 'it was' : 'they were'} saved before a backup was restored. Delete ${unreadable.length === 1 ? 'it' : 'them'} on the Reports page.`);
  } catch (e) {
    add('Reports', 'bad', `The saved reports couldn't be read: ${why(e)}.`);
  }

  // ---- backups
  if (d.chosenDir && d.chosenDir !== d.backupDir) add('Backups', 'warn', `The backup folder chosen in Settings, ${d.chosenDir}, can't be written to, so backups are going to ${d.backupDir} instead.`);
  try {
    const last = d.backups.latest();
    if (!last) add('Backups', 'warn', 'There are no backups yet. Make one in Settings, Backups.');
    else {
      d.vault.openSnapshot(d.backups.readBody(last.file).snapshot);
      const old = now - last.created > 14 * DAY;
      add('Backups', old ? 'warn' : 'ok', `The newest backup, from ${day(last.created)}, opens.${old ? ' It is over two weeks old: make a new one in Settings, Backups.' : ''}`);
    }
  } catch (e) {
    add('Backups', 'bad', `The newest backup couldn't be opened: ${why(e)}. Make a new one in Settings, Backups.`);
  }
  if (d.copyDir && !d.isWritable(d.copyDir)) add('Backups', 'warn', `Backups can't be copied to the second folder, ${d.copyDir}. Check it's still there.`);

  const level = items.some((i) => i.level === 'bad') ? 'bad' : items.some((i) => i.level === 'warn') ? 'warn' : 'ok';
  return { at: now, level, items };
}

module.exports = { checkSavedData };
