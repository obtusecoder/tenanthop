'use strict';
// TenantHop main process: settings, where data and backups are kept, and what must happen before the app is ready.
// Part of the main process; src/main.js starts it. State shared between the parts is in state.js.

const { app, safeStorage, protocol } = require('electron');
const fs = require('fs');
const path = require('path');
const State = require('./state');

const CLIPBOARD_CLEAR_MS = 30 * 1000;
const PASSWORD_FILL_LOADS = 3; // stop re-filling after this many sign-in page loads
const CREDS_FORGET_MS = 3 * 60 * 1000; // a tab forgets its login after 3 minutes regardless
const ZOOM_MIN = -3;
const ZOOM_MAX = 5;

// ---------------------------------------------------------------- setup

// Linux in a virtual machine: the virtual graphics card often makes Chromium's GPU process
// crash, leaving the window blank or not opening at all. Draw without the GPU there.
function inVirtualMachine() {
  if (process.platform !== 'linux') return false;
  try {
    const id = ['product_name', 'sys_vendor', 'board_vendor']
      .map((f) => fs.readFileSync(`/sys/class/dmi/id/${f}`, 'utf8'))
      .join(' ');
    return /virtualbox|vmware|kvm|qemu|hyper-v|microsoft corporation virtual|parallels|xen|bochs|proxmox/i.test(id);
  } catch {
    return false;
  }
}
if (process.env.TENANTHOP_DISABLE_GPU === '1' || app.commandLine.hasSwitch('disable-gpu') || inVirtualMachine()) app.disableHardwareAcceleration();

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

// Saved reports are shown from this private address, never from a file or the web.
protocol.registerSchemesAsPrivileged([{ scheme: 'tenanthop-report', privileges: { standard: true, secure: true } }]);

const dataDir = app.getPath('userData');
const settingsFile = path.join(dataDir, 'settings.json');
const DEFAULT_SETTINGS = { theme: 'system', backupDir: null, autoLockMinutes: 15, idleCloseHours: 4, checkUpdates: true, bounds: null, reportKeep: 0, passwordDays: 90, weekly: { day: -1, mode: 'remind' } };
const REPORT_KEEP_CHOICES = [0, 5, 10, 20, 50];
const PASSWORD_DAYS_CHOICES = [0, 30, 60, 90, 180, 365];
const REJECT_WATCH_MS = 2 * 60 * 1000; // how long after typing a password to watch for "incorrect password"

const settingsExisted = fs.existsSync(settingsFile); // false on a brand-new install
State.settings = loadSettings();
// win: shared, in state.js
// vault: shared, in state.js
// backups: shared, in state.js
// lastImportPath: shared, in state.js

function loadSettings() {
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(fs.readFileSync(settingsFile, 'utf8')) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function saveSettings() {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(settingsFile, JSON.stringify(State.settings, null, 2));
}

function isWritable(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, '.write-test');
    fs.writeFileSync(probe, 'ok');
    fs.unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

// Backups go in a "TenantHop Backups" folder beside the installed app.
// (Not inside it: Windows updates replace the app folder, which would delete them.)
function defaultBackupDir() {
  const candidates = [];
  if (app.isPackaged) {
    if (process.platform === 'linux' && process.env.APPIMAGE) {
      candidates.push(path.join(path.dirname(process.env.APPIMAGE), 'TenantHop Backups'));
    } else {
      candidates.push(path.join(path.dirname(path.dirname(process.execPath)), 'TenantHop Backups'));
    }
  }
  candidates.push(path.join(dataDir, 'Backups'));
  return candidates.find(isWritable) || candidates[candidates.length - 1];
}

function backupDir() {
  return State.settings.backupDir && isWritable(State.settings.backupDir) ? State.settings.backupDir : defaultBackupDir();
}

// Key protection by the operating system (Windows DPAPI, Linux keyring).
function osBackend() {
  try {
    return process.platform === 'linux' ? safeStorage.getSelectedStorageBackend() : 'os';
  } catch {
    return 'unknown';
  }
}

const osProtection = {
  available() {
    // On Linux without a keyring Electron falls back to a fixed key ("basic_text"),
    // which is not real protection, so we treat that as unavailable.
    return safeStorage.isEncryptionAvailable() && osBackend() !== 'basic_text';
  },
  protect(buf) {
    return safeStorage.encryptString(buf.toString('base64')).toString('base64');
  },
  unprotect(str) {
    return Buffer.from(safeStorage.decryptString(Buffer.from(str, 'base64')), 'base64');
  },
};

Object.assign(module.exports, { CLIPBOARD_CLEAR_MS, CREDS_FORGET_MS, DEFAULT_SETTINGS, PASSWORD_DAYS_CHOICES, PASSWORD_FILL_LOADS, REJECT_WATCH_MS, REPORT_KEEP_CHOICES, ZOOM_MAX, ZOOM_MIN, backupDir, dataDir, isWritable, osProtection, saveSettings, settingsExisted });
