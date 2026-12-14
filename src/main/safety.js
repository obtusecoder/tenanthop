'use strict';
// TenantHop main process: clearing copied passwords, locking, and closing tabs nobody is using.
// Part of the main process; src/main.js starts it. State shared between the parts is in state.js.

const { clipboard, powerMonitor } = require('electron');
const { idleGroupsToClose } = require('../idle');
const State = require('./state');
const Setup = require('./setup');
const MainWindow = require('./window');
const Tabs = require('./tabs');
const TabActions = require('./tab-actions');
const ReportFiles = require('./report-files');
const { plural } = require('../words');

// ---------------------------------------------------------------- clipboard

let clipTimer = null;
let lastCopied = null;

function copyTemporarily(text) {
  clipboard.writeText(text);
  lastCopied = text;
  clearTimeout(clipTimer);
  clipTimer = setTimeout(clearOurClipboard, Setup.CLIPBOARD_CLEAR_MS);
}

function clearOurClipboard() {
  if (lastCopied !== null && clipboard.readText() === lastCopied) clipboard.clear();
  lastCopied = null;
}


// ---------------------------------------------------------------- locking

function lockApp() {
  if (!State.vault || !State.vault.isUnlocked || !State.vault.needsPassword()) return;
  ReportFiles.cancelReports();
  ReportFiles.closeReportWindows();
  State.vault.lock();
  State.viewsHidden = true;
  Tabs.layoutViews();
  MainWindow.send('app:locked');
}

function startAutoLockWatch() {
  setInterval(() => {
    const mins = Number(State.settings.autoLockMinutes) || 0;
    if (mins > 0 && State.vault && State.vault.isUnlocked && State.vault.needsPassword() && powerMonitor.getSystemIdleTime() >= mins * 60) {
      lockApp();
    }
  }, 30 * 1000);
  powerMonitor.on('lock-screen', lockApp);
}

// ---------------------------------------------------------------- idle tabs

function startIdleWatch() {
  setInterval(() => {
    const groups = idleGroupsToClose([...Tabs.tabs.values()], Number(State.settings.idleCloseHours) || 0);
    for (const partition of groups) {
      const group = [...Tabs.tabs.values()].filter((t) => t.partition === partition);
      if (!group.length) continue;
      const name = group[0].name;
      Promise.all(group.map((t) => TabActions.closeTab(t.id))).then(() =>
        MainWindow.send('ui:toast', { kind: 'info', text: `Closed "${name}" after ${plural(State.settings.idleCloseHours, 'hour')} unused. Its sign-in was cleared.` })
      );
    }
  }, 60 * 1000);
}

Object.assign(module.exports, { clearOurClipboard, copyTemporarily, lockApp, startAutoLockWatch, startIdleWatch });
