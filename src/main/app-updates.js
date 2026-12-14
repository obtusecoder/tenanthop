'use strict';
// TenantHop main process: checking for and installing updates, and What's new.
// Part of the main process; src/main.js starts it. State shared between the parts is in state.js.

const { app, shell, powerMonitor, net } = require('electron');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const updates = require('../updates');
const { checkSavedData } = require('../datacheck');
const SRC_DIR = path.join(__dirname, '..'); // src/, where the app's other files are
const State = require('./state');
const Setup = require('./setup');
const MainWindow = require('./window');
const TabActions = require('./tab-actions');
const Safety = require('./safety');

// ---------------------------------------------------------------- updates

// latestUpdate: shared, in state.js

// lastUpdateCheck: shared, in state.js — { at, ok } shown in Settings
let lastGoodCheckAt = 0;
let checkInFlight = null;

async function checkForUpdates({ manual = false } = {}) {
  if (!manual && !State.settings.checkUpdates) return null;
  if (checkInFlight) return checkInFlight; // one check at a time
  checkInFlight = (async () => {
    try {
      State.latestUpdate = await updates.checkLatest(app.getVersion(), (url, opts) => net.fetch(url, opts));
      State.lastUpdateCheck = { at: Date.now(), ok: true };
      lastGoodCheckAt = Date.now();
    } catch {
      State.lastUpdateCheck = { at: Date.now(), ok: false };
      MainWindow.send('app:update-check', State.lastUpdateCheck);
      if (manual) throw new Error('UPDATE_CHECK_FAILED');
      return null;
    }
    MainWindow.send('app:update-check', State.lastUpdateCheck);
    if (State.latestUpdate) {
      // Can this copy install it by itself? (Not the .deb: that needs sudo.)
      State.latestUpdate.canInstall = !!updates.pickAsset(State.latestUpdate.assets, process.platform, { appImage: process.env.APPIMAGE });
      MainWindow.send('app:update', State.latestUpdate);
    }
    return State.latestUpdate;
  })();
  try {
    return await checkInFlight;
  } finally {
    checkInFlight = null;
  }
}

// When to check automatically:
//  - 5 seconds after TenantHop opens
//  - every 5 minutes after a failed check (no internet yet, GitHub busy) until one works
//  - every 6 hours while open
//  - when you come back to the window, if the last good check was over an hour ago
//  - after the computer wakes from sleep
function scheduleUpdateChecks() {
  setTimeout(() => checkForUpdates(), 5 * 1000);
  setInterval(() => {
    const now = Date.now();
    if (State.lastUpdateCheck && !State.lastUpdateCheck.ok && now - State.lastUpdateCheck.at >= 5 * 60 * 1000) checkForUpdates();
    else if (lastGoodCheckAt && now - lastGoodCheckAt >= 6 * 60 * 60 * 1000) checkForUpdates();
  }, 60 * 1000);
  if (State.win) {
    State.win.on('focus', () => {
      if (Date.now() - lastGoodCheckAt >= 60 * 60 * 1000) checkForUpdates();
    });
  }
  powerMonitor.on('resume', () => setTimeout(() => checkForUpdates(), 15 * 1000));
}

let installing = false;

// ---------------------------------------------------------------- what's new

// pendingWhatsNew: shared, in state.js — shown once after TenantHop has been updated

function loadChangelog() {
  try {
    return JSON.parse(fs.readFileSync(path.join(SRC_DIR, 'changelog.json'), 'utf8'));
  } catch {
    return [];
  }
}

function noteVersionAfterStart() {
  const current = app.getVersion();
  if (!Setup.settingsExisted) {
    // Brand-new install: nothing to announce.
  } else if (State.settings.lastVersion !== current) {
    // Updated. Versions before 1.1.4 didn't record lastVersion, so it may be missing.
    const from = State.settings.lastVersion && updates.isNewer(current, State.settings.lastVersion) ? State.settings.lastVersion : null;
    const entries = updates.changesSince(loadChangelog(), from, current);
    if (entries.length) State.pendingWhatsNew = { version: current, entries };
  }
  State.settings.lastVersion = current;
  Setup.saveSettings();
}

// Checks the saved data opens: after an update (with What's new) and from Settings.
function savedDataCheck() {
  State.vault.requireUnlocked();
  State.backups.setDir(Setup.backupDir());
  return checkSavedData({
    vault: State.vault,
    reports: State.reports,
    backups: State.backups,
    backupDir: Setup.backupDir(),
    chosenDir: State.settings.backupDir || '',
    copyDir: State.settings.backupCopyDir || '',
    // Only looks: unlike Setup.isWritable, this never creates a missing folder.
    isWritable: (dir) => {
      try {
        fs.accessSync(dir, fs.constants.W_OK);
        return fs.statSync(dir).isDirectory();
      } catch {
        return false;
      }
    },
  });
}

// Downloads the new version, checks it, then installs it and restarts TenantHop.
async function installUpdate() {
  if (!State.latestUpdate) throw new Error('NO_UPDATE');
  if (installing) return;
  const asset = updates.pickAsset(State.latestUpdate.assets, process.platform, { appImage: process.env.APPIMAGE });
  if (!asset || !app.isPackaged) {
    await shell.openExternal(State.latestUpdate.url); // e.g. the .deb: install it by hand
    return { opened: true };
  }
  installing = true;
  try {
    const dest = path.join(app.getPath('temp'), 'TenantHop-update', path.basename(asset.name));
    await updates.downloadAsset(asset, dest, (url, opts) => net.fetch(url, opts), (percent) => MainWindow.send('app:update-progress', { percent }));
    MainWindow.send('app:update-progress', { percent: 100, installing: true });
    await TabActions.closeAllTabs(); // wipes every tenant sign-in first
    Safety.clearOurClipboard();

    if (asset.kind === 'nsis') {
      // Silent install over this copy (same folder), then start the new version.
      spawn(dest, ['/S', '--updated', '--force-run'], { detached: true, stdio: 'ignore' }).unref();
      setTimeout(() => app.quit(), 500);
    } else if (asset.kind === 'appimage') {
      const target = process.env.APPIMAGE;
      const next = `${target}.new`;
      fs.copyFileSync(dest, next);
      fs.chmodSync(next, 0o755);
      fs.renameSync(next, target); // replaces the AppImage you started
      fs.rmSync(dest, { force: true });
      app.relaunch({ execPath: target, args: process.argv.slice(1) });
      app.exit(0);
    }
    return { installing: true };
  } catch (e) {
    installing = false;
    MainWindow.send('app:update-progress', { failed: true });
    throw new Error(e && /^UPDATE_/.test(e.message) ? e.message : 'UPDATE_INSTALL_FAILED');
  }
}

Object.assign(module.exports, { checkForUpdates, installUpdate, loadChangelog, noteVersionAfterStart, savedDataCheck, scheduleUpdateChecks });
