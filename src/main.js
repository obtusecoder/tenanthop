'use strict';
// TenantHop main process: the window, the encrypted vault, backups, and the
// tenant tabs. Each tenant tab gets its own private, in-memory browser session,
// so tenants can never see each other's sign-in, and closing a tab wipes it.
// The main process is split into parts in src/main/, one per area; this file loads them in their
// original order (so anything they do as they load happens in the same order) and starts the app.

const { app, Menu } = require('electron');
const path = require('path');
const { Vault } = require('./vault');
const { Backups } = require('./backups');
const { PageCache } = require('./pagecache');
const { ReportStore } = require('./report/store');
const State = require('./main/state');
const Setup = require('./main/setup');
const MainWindow = require('./main/window');
const Tabs = require('./main/tabs');
const Ps = require('./main/ps');
const TabActions = require('./main/tab-actions');
const Safety = require('./main/safety');
const BackupJobs = require('./main/backup-jobs');
const AppUpdates = require('./main/app-updates');
require('./main/report-runs');
const ReportFiles = require('./main/report-files');
require('./main/mail');
const Ipc = require('./main/ipc');

// ---------------------------------------------------------------- start

app.on('second-instance', () => {
  if (State.win) {
    if (State.win.isMinimized()) State.win.restore();
    State.win.focus();
  }
});

// Windows shows notifications under the app's ID (the same one the installer uses).
if (process.platform === 'win32') app.setAppUserModelId('com.obtusecoder.tenanthop');

app.whenReady().then(() => {
  Ps.removeOldPsScripts();
  Menu.setApplicationMenu(null);
  app.userAgentFallback = Tabs.cleanUserAgent(app.userAgentFallback);
  State.vault = new Vault({ dir: Setup.dataDir, os: Setup.osProtection });
  State.backups = new Backups({ dir: Setup.backupDir() });
  State.reports = new ReportStore(path.join(Setup.dataDir, 'reports'), () => {
    State.vault.requireUnlocked();
    return State.vault.key;
  });
  State.pageCache = new PageCache({ dir: path.join(Setup.dataDir, 'page-cache'), getKey: () => (State.vault && State.vault.isUnlocked ? State.vault.key : null) });

  // Open the vault straight away when it is protected by your OS account.
  if (State.vault.exists() && !State.vault.needsPassword()) {
    try {
      State.vault.unlock();
      TabActions.flushActivity(); // marks sessions left open by a crash as "end unknown"
    } catch {
      /* the window will explain the problem */
    }
  }

  Ipc.registerIpc();
  MainWindow.createWindow();
  Safety.startAutoLockWatch();
  Safety.startIdleWatch();
  AppUpdates.noteVersionAfterStart();
  AppUpdates.scheduleUpdateChecks();
  BackupJobs.runBackupIfDue();
  setInterval(() => BackupJobs.runBackupIfDue(), 60 * 60 * 1000); // check hourly while open
});

app.on('before-quit', () => {
  Safety.clearOurClipboard();
  ReportFiles.cancelReports();
  for (const t of Tabs.tabs.values()) t.creds = null;
  // Record when each open tenant session ended.
  const now = Date.now();
  for (const partition of [...TabActions.sessionLog.keys()]) TabActions.endActivity(partition, now);
  if (State.vault) State.vault.lock();
});

app.on('window-all-closed', () => app.quit());

module.exports = { cleanUserAgent: Tabs.cleanUserAgent };
