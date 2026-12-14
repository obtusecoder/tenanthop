'use strict';
// TenantHop main process: making, checking and restoring backups.
// Part of the main process; src/main.js starts it. State shared between the parts is in state.js.

const { nativeTheme } = require('electron');
const path = require('path');
const fullExport = require('../fullexport');
const c = require('../crypto');
const { ReportStore } = require('../report/store');
const State = require('./state');
const Setup = require('./setup');
const MainWindow = require('./window');
const Ipc = require('./ipc');

// ---------------------------------------------------------------- backups

// A backup of everything: the vault, the settings (encrypted with the vault's key) and copies of
// the saved reports, then all of it to the second folder if one is set.
function fullBackup(reason) {
  State.backups.setDir(Setup.backupDir());
  const extra = State.vault.isUnlocked ? { settings: c.encryptJSON(fullExport.settingsForExport(State.settings), State.vault.key) } : {};
  const file = State.backups.create(State.vault.snapshot(), reason, new Date(), extra);
  State.backups.syncReports(path.join(Setup.dataDir, 'reports'));
  const copy = State.settings.backupCopyDir;
  if (copy) {
    try {
      State.backups.mirror(copy);
    } catch (e) {
      MainWindow.send('ui:toast', { kind: 'error', text: `Backup saved, but couldn't be copied to ${copy}: ${e.message}` });
    }
  }
  return file;
}

function runBackupIfDue(reason = 'weekly') {
  try {
    if (State.vault && State.vault.exists() && State.backups.isDue()) {
      fullBackup(reason);
      MainWindow.send('backups:changed');
    }
  } catch (e) {
    MainWindow.send('ui:toast', { kind: 'error', text: `Automatic backup failed: ${e.message}` });
  }
}

/**
 * What a backup holds, for choosing what to bring back: counts, and what's missing here.
 */
function inspectBackup(file) {
  State.backups.setDir(Setup.backupDir());
  const body = State.backups.readBody(file);
  const { data } = State.vault.openSnapshot(body.snapshot);
  const here = State.vault.fullData();
  const key = (t) => `${String(t.name || '').toLowerCase()}|${String(t.email || '').toLowerCase()}|${String(t.tenantId || '').toLowerCase()}`;
  const ours = new Set(here.tenants.map(key));
  const live = data.tenants.filter((t) => !t.deletedAt);
  const reportIds = State.backups.reportIds();
  const have = new Set(State.reports.list().map((m) => m.id));
  return {
    created: Date.parse(body.created) || 0,
    tenants: live.length,
    bin: data.tenants.length - live.length,
    missingTenants: data.tenants.filter((t) => !ours.has(key(t))).map((t) => t.name).slice(0, 50),
    accepted: data.tenants.reduce((n, t) => n + Object.keys(t.accepted || {}).length, 0),
    activity: (data.activity || []).length,
    reports: reportIds.length,
    missingReports: reportIds.filter((id) => !have.has(id)).length,
    settings: !!body.settings,
  };
}

/**
 * Brings back chosen parts of a backup without overwriting what's here: tenants that are missing,
 * accepted checks, Activity, reports that are missing, and (if chosen) the settings.
 */
async function restoreParts(file, parts = {}) {
  State.backups.setDir(Setup.backupDir());
  const body = State.backups.readBody(file);
  const { data, key } = State.vault.openSnapshot(body.snapshot);
  // A safety copy first, like a full restore.
  fullBackup('before restore');
  const merged = State.vault.mergeFull(data, Date.now(), { tenants: !!parts.tenants, accepted: !!parts.accepted, activity: !!parts.activity });
  let reportsBack = 0;
  if (parts.reports) {
    const from = new ReportStore(State.backups.reportsDir, () => key);
    const have = new Set(State.reports.list().map((m) => m.id));
    for (const id of State.backups.reportIds()) {
      if (have.has(id)) continue;
      const p = from.rawParts(id);
      if (!p) continue;
      try {
        if (State.reports.saveRaw({ ...p, meta: { ...p.meta, tenantId: merged.idMap[p.meta.tenantId] || p.meta.tenantId } })) reportsBack++;
      } catch {
        /* a damaged copy is skipped */
      }
    }
    if (reportsBack) MainWindow.send('reports:changed', {});
  }
  let settingsBack = false;
  if (parts.settings && body.settings) {
    const old = c.decryptJSON(body.settings, key);
    for (const k of fullExport.SETTINGS) {
      if (old[k] === undefined) continue;
      if (k === 'backupDir') continue; // the backups being restored from stay where they are
      State.settings[k] = old[k];
    }
    if (State.settings.weekly && State.settings.weekly.folder && !Setup.isWritable(State.settings.weekly.folder)) State.settings.weekly = { ...State.settings.weekly, folder: '' };
    Setup.saveSettings();
    nativeTheme.themeSource = State.settings.theme || 'system';
    settingsBack = true;
  }
  key.fill(0);
  return { tenants: merged.added, accepted: parts.accepted ? merged.matched : 0, activity: merged.activity, reports: reportsBack, settings: settingsBack, state: Ipc.appState() };
}

Object.assign(module.exports, { fullBackup, inspectBackup, restoreParts, runBackupIfDue });
