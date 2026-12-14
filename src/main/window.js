'use strict';
// TenantHop main process: the main window.
// Part of the main process; src/main.js starts it. State shared between the parts is in state.js.

const { BrowserWindow, nativeTheme } = require('electron');
const path = require('path');
const SRC_DIR = path.join(__dirname, '..'); // src/, where the app's other files are
const State = require('./state');
const Setup = require('./setup');
const ReportFiles = require('./report-files');

// ---------------------------------------------------------------- window

// Colours for the window's minimise / maximise / close buttons, matching the top bar.
// Text size: the whole window (and report windows) drawn larger. Microsoft's pages in tabs
// keep their own size.
const TEXT_SIZES = [1, 1.15, 1.3];
function textZoom() {
  return TEXT_SIZES.includes(Number(State.settings.textSize)) ? Number(State.settings.textSize) : 1;
}

function overlayColors() {
  // The window buttons line up with TenantHop's top bar, which grows with the text size.
  const height = Math.round(38 * textZoom());
  return nativeTheme.shouldUseDarkColors ? { color: '#0e1012', symbolColor: '#c3c9cf', height } : { color: '#eceeef', symbolColor: '#23282d', height };
}

function createWindow() {
  nativeTheme.themeSource = State.settings.theme;
  const b = State.settings.bounds || {};
  State.win = new BrowserWindow({
    width: b.width || 1360,
    height: b.height || 860,
    x: b.x,
    y: b.y,
    minWidth: 900,
    minHeight: 560,
    title: 'TenantHop',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0e1012' : '#eceeef',
    autoHideMenuBar: true,
    // TenantHop draws its own top bar; Windows/Linux draw the window buttons over it.
    titleBarStyle: 'hidden',
    titleBarOverlay: overlayColors(),
    show: false,
    icon: path.join(SRC_DIR, '..', 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(SRC_DIR, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  if (b.maximized) State.win.maximize();
  State.win.webContents.on('did-finish-load', () => State.win.webContents.setZoomFactor(textZoom()));
  State.win.once('ready-to-show', () => State.win.show());
  State.win.loadFile(path.join(SRC_DIR, 'renderer', 'index.html'));

  nativeTheme.on('updated', () => {
    try {
      if (State.win && !State.win.isDestroyed()) State.win.setTitleBarOverlay(overlayColors());
    } catch {
      /* not supported on this system */
    }
  });

  // The app window itself never navigates anywhere or opens pop-ups.
  State.win.webContents.on('will-navigate', (e) => e.preventDefault());
  State.win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  State.win.on('close', () => {
    State.settings.bounds = { ...State.win.getNormalBounds(), maximized: State.win.isMaximized() };
    Setup.saveSettings();
  });
  State.win.on('closed', () => {
    State.win = null;
    // Report windows close with TenantHop's main window, so it never keeps running without it.
    ReportFiles.closeReportWindows();
  });
}

function send(channel, payload) {
  if (State.win && !State.win.isDestroyed()) State.win.webContents.send(channel, payload);
}

Object.assign(module.exports, { TEXT_SIZES, createWindow, overlayColors, send, textZoom });
