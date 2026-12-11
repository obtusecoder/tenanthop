'use strict';
// TenantHop main process: the window, the encrypted vault, backups, and the
// tenant tabs. Each tenant tab gets its own private, in-memory browser session,
// so tenants can never see each other's sign-in, and closing a tab wipes it.

const {
  app,
  BrowserWindow,
  WebContentsView,
  ipcMain,
  safeStorage,
  session,
  clipboard,
  dialog,
  nativeTheme,
  shell,
  powerMonitor,
  Menu,
  net,
  protocol,
  Notification,
} = require('electron');
const fs = require('fs');
const crypto = require('crypto');
const path = require('path');
const { spawn } = require('child_process');
const { Vault, DEFAULT_START_URL } = require('./vault');
const { Backups } = require('./backups');
const autofill = require('./autofill');
const { portalLinks, portalByKey, userPageFor, sharePointAdminUrl } = require('./portals');
const { PageCache, attach: attachPageCache } = require('./pagecache');
const fullExport = require('./fullexport');
const c = require('./crypto');
const { lookupTenant } = require('./lookup');
const updates = require('./updates');
const { idleGroupsToClose } = require('./idle');
const reportSignIn = require('./report/signin');
const { graphClient, exchangeClient, billingClient } = require('./report/api');
const { collect } = require('./report/collect');
const reportPage = require('./report/render');
const { ReportStore } = require('./report/store');
const { authority: reportAuthority } = require('./report/oauth');
const { checkTenant, cannotIdentify } = require('./report/tenantcheck');
const powershell = require('./powershell');
const { snapshotOf, diff: reportDiff } = require('./report/changes');
const { recorder, replay } = require('./report/replay');
const { renderClient, WHY } = require('./report/client');
const { renderOverviewReport, overviewCsv } = require('./report/overview');
const mailcheck = require('./mailcheck');
const { makeDns } = require('./dnsquery');
const { makeRdap } = require('./report/rdap');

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
let settings = loadSettings();
let win = null;
let vault = null;
let backups = null;
let lastImportPath = null;

function loadSettings() {
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(fs.readFileSync(settingsFile, 'utf8')) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

// Drops anything malformed, and marks over a year old (a Not now that has run out goes too).
function cleanTodo(t) {
  const out = {};
  const now = Date.now();
  for (const [k, v] of Object.entries(t && typeof t === 'object' ? t : {})) {
    if (!v || !['done', 'later', 'ignored'].includes(v.m) || !(v.at > now - 365 * 864e5)) continue;
    if (v.m === 'later' && !(v.until > now)) continue;
    out[k] = { m: v.m, at: Number(v.at), ...(v.m === 'later' ? { until: Number(v.until) } : {}) };
  }
  return out;
}

function saveSettings() {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(settingsFile, JSON.stringify(settings, null, 2));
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
  return settings.backupDir && isWritable(settings.backupDir) ? settings.backupDir : defaultBackupDir();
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

// ---------------------------------------------------------------- window

// Colours for the window's minimise / maximise / close buttons, matching the top bar.
// Text size: the whole window (and report windows) drawn larger. Microsoft's pages in tabs
// keep their own size.
const TEXT_SIZES = [1, 1.15, 1.3];
function textZoom() {
  return TEXT_SIZES.includes(Number(settings.textSize)) ? Number(settings.textSize) : 1;
}

function overlayColors() {
  // The window buttons line up with TenantHop's top bar, which grows with the text size.
  const height = Math.round(38 * textZoom());
  return nativeTheme.shouldUseDarkColors ? { color: '#0e1012', symbolColor: '#c3c9cf', height } : { color: '#eceeef', symbolColor: '#23282d', height };
}

function createWindow() {
  nativeTheme.themeSource = settings.theme;
  const b = settings.bounds || {};
  win = new BrowserWindow({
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
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  if (b.maximized) win.maximize();
  win.webContents.on('did-finish-load', () => win.webContents.setZoomFactor(textZoom()));
  win.once('ready-to-show', () => win.show());
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  nativeTheme.on('updated', () => {
    try {
      if (win && !win.isDestroyed()) win.setTitleBarOverlay(overlayColors());
    } catch {
      /* not supported on this system */
    }
  });

  // The app window itself never navigates anywhere or opens pop-ups.
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  win.on('close', () => {
    settings.bounds = { ...win.getNormalBounds(), maximized: win.isMaximized() };
    saveSettings();
  });
  win.on('closed', () => {
    win = null;
    // Report windows close with TenantHop's main window, so it never keeps running without it.
    closeReportWindows();
  });
}

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

// ---------------------------------------------------------------- tabs

const tabs = new Map(); // tabId -> tab
let tabCounter = 0;
let activeTabId = null; // null = home screen
let viewBounds = { x: 0, y: 0, width: 0, height: 0 };
let viewsHidden = false; // true while a dialog or the lock screen is showing

function cleanUserAgent(ua) {
  return ua.replace(/\s(TenantHop|tenanthop|Electron)\/\S+/g, '');
}

function prepareSession(ses, loginHint) {
  ses.setUserAgent(cleanUserAgent(ses.getUserAgent()));
  // Tell Microsoft which account is signing in, so it skips the email screen.
  // Only touches Microsoft's own sign-in addresses (see addLoginHint).
  ses.webRequest.onBeforeRequest(
    { urls: ['https://login.microsoftonline.com/*', 'https://login.microsoft.com/*'] },
    (details, cb) => {
      const next = details.resourceType === 'mainFrame' ? autofill.addLoginHint(details.url, loginHint) : null;
      cb(next ? { redirectURL: next } : {});
    }
  );
  const allowed = new Set(['clipboard-sanitized-write', 'fullscreen']);
  ses.setPermissionRequestHandler((_wc, permission, cb) => cb(allowed.has(permission)));
  ses.setPermissionCheckHandler((_wc, permission) => allowed.has(permission));
}

function tabInfo(t) {
  const wc = t.view.webContents;
  let url = '';
  let canBack = false;
  let canForward = false;
  if (!wc.isDestroyed()) {
    url = wc.getURL();
    canBack = wc.navigationHistory.canGoBack();
    canForward = wc.navigationHistory.canGoForward();
  }
  return {
    id: t.id,
    tenantId: t.tenantId,
    accountId: t.accountId || null,
    accountLabel: t.accountLabel || '',
    passkey: !!t.passkey,
    name: t.name,
    pageTitle: t.pageTitle,
    url,
    loading: t.loading,
    canBack,
    canForward,
    isChild: !!t.parentId,
    onSignInPage: autofill.isLoginUrl(url),
    covered: !!t.covered,
    zoomPercent: Math.round(Math.pow(1.2, t.zoom || 0) * 100),
    lastUsed: Math.max(...[...tabs.values()].filter((x) => x.partition === t.partition).map((x) => x.lastUsed || 0)),
  };
}

// Microsoft's admin centres change their title and address many times a second while loading.
// Tab updates are sent at most once a frame instead of once per change.
let pushTimer = null;
// ---------------------------------------------------------------- shared page files

// One encrypted copy of Microsoft's public page code for every tenant's tabs (see pagecache.js).
let pageCache = null;
// Turned off in 2.4.1 while a stuck sign-in was looked into. Back in 2.5.0, now checked before
// every release against Microsoft's real sign-in page (test/electron/cache-live.js), with tabs
// opened and closed in turn. Off unless turned on in Settings.
const SHARED_PAGE_FILES_AVAILABLE = true;
function sharedPageFilesOn() {
  return SHARED_PAGE_FILES_AVAILABLE && settings.pageCache === true;
}
function useSharedPageFiles(tab) {
  if (!pageCache || !sharedPageFilesOn() || tab.cacheOff || tab.view.webContents.isDestroyed()) return;
  tab.cacheOff = attachPageCache(tab.view.webContents.debugger, pageCache);
}
function stopSharedPageFiles(tab) {
  if (tab.cacheOff) tab.cacheOff();
  tab.cacheOff = null;
}

function pushTabs() {
  if (pushTimer) return;
  pushTimer = setTimeout(() => {
    pushTimer = null;
    send('tabs:changed', { tabs: [...tabs.values()].map(tabInfo), activeTabId });
  }, 16);
}

function layoutViews() {
  for (const t of tabs.values()) {
    const show = !viewsHidden && !t.covered && t.id === activeTabId && viewBounds.width > 0;
    t.view.setVisible(show);
    if (show) t.view.setBounds(viewBounds);
  }
}

function focusActiveTab() {
  const t = tabs.get(activeTabId);
  if (t && !viewsHidden && !t.covered) t.view.webContents.focus();
}

function selectTab(id) {
  activeTabId = id && tabs.has(id) ? id : null;
  if (activeTabId) tabs.get(activeTabId).lastUsed = Date.now();
  layoutViews();
  pushTabs();
  focusActiveTab();
}

// Gives a tab the tenant's email and password for auto-fill, for a limited time only.
function setCreds(tab, creds) {
  clearTimeout(tab.credsTimer);
  tab.creds = creds && creds.email ? creds : null;
  tab.loginLoads = 0;
  tab.covered = !!tab.creds; // show "Signing in…" while it fills in
  tab.hasPassword = !!(tab.creds && tab.creds.password);
  if (tab.creds) {
    tab.credsTimer = setTimeout(() => {
      tab.creds = null;
    }, CREDS_FORGET_MS);
    startCoverWatch(tab);
    if (tab.hasPassword) startRejectWatch(tab);
  }
}

// Watches for Microsoft saying the saved password is wrong, for a couple of minutes after
// sign-in starts (also after "Show the page now"). Then TenantHop stops typing that password
// (so the account isn't locked out by retries) and asks whether it was changed.
function startRejectWatch(tab) {
  clearInterval(tab.rejectTimer);
  tab.pwRejected = false;
  const started = Date.now();
  let busy = false;
  const timer = (tab.rejectTimer = setInterval(async () => {
    const wc = tab.view.webContents;
    if (!tabs.has(tab.id) || wc.isDestroyed() || Date.now() - started > REJECT_WATCH_MS) return clearInterval(timer);
    if (busy || !autofill.isLoginUrl(wc.getURL())) return;
    busy = true;
    try {
      const report = await wc.executeJavaScriptInIsolatedWorld(999, [{ code: autofill.REPORT_SCRIPT }]).catch(() => null);
      if (report && report.pwRejected && !tab.pwRejected) {
        tab.pwRejected = true;
        clearInterval(timer);
        if (tab.creds) tab.creds.password = '';
        uncover(tab);
        let email = '';
        try {
          email = (vault.account(tab.tenantId, tab.accountId) || {}).email || '';
        } catch {
          /* tenant or account deleted meanwhile */
        }
        send('tabs:password-rejected', { tabId: tab.id, tenantId: tab.tenantId, accountId: tab.accountId, name: tab.name, accountLabel: tab.accountLabel, email });
      }
    } finally {
      busy = false;
    }
  }, 700));
}

function createTabView({ tenantId, name, partition, parentId, url, creds, allowPasskeys, loginHint, accountId, accountLabel, passkey }) {
  const ses = session.fromPartition(partition); // no "persist:" prefix = memory only
  if (!parentId) prepareSession(ses, loginHint);
  // Start the connections to Microsoft's sign-in and the page while the tab is still being made.
  try {
    if (!parentId) ses.preconnect({ url: 'https://login.microsoftonline.com', numSockets: 2 });
    if (/^https:\/\//.test(url || '')) ses.preconnect({ url: new URL(url).origin, numSockets: 2 });
  } catch {
    /* only a head start */
  }

  const view = new WebContentsView({
    webPreferences: {
      session: ses,
      preload: path.join(__dirname, 'tab-preload.js'),
      // Read by tab-preload.js: whether passkeys / security keys may be used.
      additionalArguments: [`--tenanthop-passkeys=${allowPasskeys ? 'on' : 'off'}`],
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  view.setBackgroundColor('#ffffff');

  const tab = {
    id: `tab-${++tabCounter}`,
    tenantId,
    accountId: accountId || null,
    accountLabel: accountLabel || '',
    passkey: !!passkey,
    name,
    partition,
    parentId: parentId || null,
    view,
    pageTitle: '',
    loading: true,
    creds: null, // set by setCreds(); only kept until sign-in finishes
    loginLoads: 0,
    covered: false,
    hasPassword: false,
    allowPasskeys: !!allowPasskeys,
    zoom: 0,
    lastUsed: Date.now(),
  };
  tabs.set(tab.id, tab);
  useSharedPageFiles(tab);
  win.contentView.addChildView(view);
  wireTab(tab);
  setCreds(tab, creds);
  view.webContents.loadURL(url).catch(() => {
    /* load errors are shown by the page itself */
  });
  return tab;
}

function uncover(tab) {
  if (!tab.covered) return;
  tab.covered = false;
  layoutViews();
  pushTabs();
  if (tab.id === activeTabId) focusActiveTab();
}

// Checks a few times a second whether it's the user's turn (2FA, an error, or done).
function startCoverWatch(tab) {
  clearInterval(tab.coverTimer); // only one watcher per tab (e.g. after "Sign in again")
  const started = Date.now();
  const seen = { login: false, email: false, pw: false };
  let busy = false;
  const timer = (tab.coverTimer = setInterval(async () => {
    const wc = tab.view.webContents;
    if (!tab.covered || !tabs.has(tab.id) || wc.isDestroyed()) return clearInterval(timer);
    if (busy) return;
    busy = true;
    try {
      const onLoginPage = autofill.isLoginUrl(wc.getURL());
      let report = null;
      if (onLoginPage) {
        seen.login = true;
        report = await wc.executeJavaScriptInIsolatedWorld(999, [{ code: autofill.REPORT_SCRIPT }]).catch(() => null);
        if (report && report.email) seen.email = true;
        if (report && report.pw) seen.pw = true;
      }
      if (
        tab.covered &&
        autofill.shouldReveal({ report, seen, hasPassword: tab.hasPassword, onLoginPage, loading: wc.isLoading(), elapsedMs: Date.now() - started })
      ) {
        clearInterval(timer);
        uncover(tab);
      }
    } finally {
      busy = false;
    }
  }, 300));
}

function wireTab(tab) {
  const wc = tab.view.webContents;

  const runAutofill = () => {
    if (!tab.creds || wc.isDestroyed()) return;
    const url = wc.getURL();
    if (autofill.isLoginUrl(url)) {
      tab.loginLoads++;
      const password = tab.loginLoads <= PASSWORD_FILL_LOADS ? tab.creds.password : '';
      wc.executeJavaScriptInIsolatedWorld(999, [{ code: autofill.buildScript({ email: tab.creds.email, password, passkey: tab.passkey }) }]).catch(() => {});
    } else if (tab.loginLoads > 0 && /(^|\.)microsoft\.com$|(^|\.)office\.com$|(^|\.)microsoftonline\.com$/.test(safeHost(url))) {
      // Signed in and through to a Microsoft portal: forget the credentials for this tab.
      tab.creds = null;
    }
  };

  wc.on('did-finish-load', runAutofill);
  wc.on('did-start-loading', () => {
    tab.loading = true;
    pushTabs();
  });
  wc.on('did-stop-loading', () => {
    tab.loading = false;
    pushTabs();
  });
  wc.on('page-title-updated', (_e, title) => {
    tab.pageTitle = title;
    pushTabs();
  });
  wc.on('did-navigate', pushTabs);
  wc.on('did-navigate-in-page', pushTabs);

  // Links that open a new window (e.g. "Exchange admin center") open as a new
  // tab in the SAME tenant session, so you stay signed in to that tenant only.
  wc.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) openChildTab(tab, url);
    return { action: 'deny' };
  });

  // Zoom is remembered per tab and re-applied when the page changes.
  wc.on('did-navigate', () => {
    if (tab.zoom) wc.setZoomLevel(tab.zoom);
  });
  wc.on('zoom-changed', (_e, direction) => zoomTab(tab, direction === 'in' ? 'in' : 'out'));
  wc.on('found-in-page', (_e, r) => {
    if (r.finalUpdate) send('tabs:found', { tabId: tab.id, active: r.activeMatchOrdinal, matches: r.matches });
  });
  wc.on('input-event', (_e, input) => {
    if (/^(mouseDown|keyDown|mouseWheel|gestureScrollBegin)$/.test(input.type)) tab.lastUsed = Date.now();
  });

  wc.on('context-menu', (_e, p) => {
    const items = [];
    if (p.isEditable) {
      items.push({ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }, { type: 'separator' });
    } else if (p.selectionText) {
      items.push({ role: 'copy' }, { type: 'separator' });
    }
    if (p.linkURL) items.push({ label: 'Copy link address', click: () => clipboard.writeText(p.linkURL) }, { type: 'separator' });
    items.push(
      { label: 'Back', enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() },
      { label: 'Reload', click: () => wc.reload() }
    );
    Menu.buildFromTemplate(items).popup({ window: win });
  });

  // Keyboard shortcuts also work while you are typing inside a tenant page.
  wc.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    tab.lastUsed = Date.now();
    const key = input.key.toLowerCase();
    if (input.control || input.meta) {
      if (key === 'w') {
        e.preventDefault();
        closeTab(tab.id);
      } else if (key === 'tab') {
        e.preventDefault();
        cycleTab(input.shift ? -1 : 1);
      } else if (key === 'k') {
        e.preventDefault();
        send('ui:palette');
        win.webContents.focus();
      } else if (/^[1-9]$/.test(key)) {
        e.preventDefault();
        selectTabByNumber(Number(key));
      } else if (key === 'f') {
        e.preventDefault();
        send('ui:find', { tabId: tab.id });
        win.webContents.focus();
      } else if (key === '=' || key === '+') {
        e.preventDefault();
        zoomTab(tab, 'in');
      } else if (key === '-' || key === '_') {
        e.preventDefault();
        zoomTab(tab, 'out');
      } else if (key === '0') {
        e.preventDefault();
        zoomTab(tab, 'reset');
      } else if (key === 'r') {
        e.preventDefault();
        wc.reload();
      }
    } else if (key === 'f5') {
      e.preventDefault();
      wc.reload();
    } else if (key === 'f11') {
      e.preventDefault();
      win.setFullScreen(!win.isFullScreen());
    } else if (input.alt && key === 'arrowleft' && wc.navigationHistory.canGoBack()) {
      e.preventDefault();
      wc.navigationHistory.goBack();
    } else if (input.alt && key === 'arrowright' && wc.navigationHistory.canGoForward()) {
      e.preventDefault();
      wc.navigationHistory.goForward();
    }
  });

  wc.on('render-process-gone', () => {
    tab.loading = false;
    tab.pageTitle = 'This page stopped working. Press Reload.';
    pushTabs();
  });
}

function safeHost(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

// A tenant's main tab (not its ↗ extra tabs). With an account: that account's tab.
// Without: the one used most recently, if any is open.
function mainTabFor(tenantId, accountId) {
  const list = [...tabs.values()].filter((t) => t.tenantId === tenantId && !t.parentId && (!accountId || t.accountId === accountId));
  return list.sort((a, b) => (b.lastUsed || 0) - (a.lastUsed || 0))[0] || null;
}

// What an account needs to sign in. Passkey accounts get no password, so it's never typed.
function signInFor(account) {
  if (!account) return { creds: null, allowPasskeys: false, passkey: false, loginHint: '' };
  const passkey = account.method === 'passkey';
  return {
    creds: { email: account.email, password: passkey ? '' : account.password },
    allowPasskeys: passkey || !!account.allowPasskeys,
    passkey,
    loginHint: account.email,
  };
}

function accountLabelOf(tenant, account) {
  if (!account || (tenant.accounts || []).length < 2) return '';
  return account.label || account.email || 'Account';
}

// Opens (or switches to) a tenant. accountId picks the account; without one, an already open
// tab of the tenant is used, otherwise the main account signs in.
function openTenant(tenantId, { url, accountId } = {}) {
  const existing = mainTabFor(tenantId, accountId);
  if (existing) {
    if (url) return openChildTab(existing, url).id;
    selectTab(existing.id);
    return existing.id;
  }
  const tenant = vault.get(tenantId);
  const account = vault.account(tenantId, accountId);
  vault.touch(tenantId);
  const label = accountLabelOf(tenant, account);
  const partition = `tenanthop-${tenantId}-${account ? account.id : 'none'}-${Date.now()}-${tabCounter + 1}`;
  startActivity(partition, tenantId, label ? `${tenant.name} (${label})` : tenant.name);
  const tab = createTabView({
    tenantId,
    name: tenant.name,
    partition,
    url: url || tenant.startUrl || DEFAULT_START_URL,
    ...signInFor(account),
    accountId: account ? account.id : null,
    accountLabel: label,
  });
  selectTab(tab.id);
  return tab.id;
}

// Every domain saved with a tenant: the main one first, then the others.
function tenantDomains(t) {
  return [t.domain, ...(t.otherDomains || [])].filter(Boolean);
}

// The domain admin centre links are built from: the .onmicrosoft.com one when there is one
// (SharePoint's admin address comes from it), otherwise the main domain.
function portalDomain(t) {
  return tenantDomains(t).find((d) => /\.onmicrosoft\.com$/i.test(d)) || t.domain;
}

// Open a tenant straight into one admin centre (right-click menu, details panel, Ctrl+K).
// Already signed in: a new ↗ tab in the same session. Otherwise: sign in, landing there.
function openTenantAt(tenantId, key, accountId) {
  const tenant = vault.get(tenantId);
  const portal = portalByKey(key, portalDomain(tenant));
  if (!portal) throw new Error('NOT_FOUND');
  return openTenant(tenantId, { url: portal.url, accountId });
}

// ---------------------------------------------------------------- PowerShell

// pwsh (PowerShell 7) if installed, else Windows PowerShell. Elsewhere, pwsh on the PATH.
function findPowerShell() {
  const exists = (p) => {
    try {
      return !!p && fs.statSync(p).isFile();
    } catch {
      return false;
    }
  };
  if (process.platform === 'win32') {
    const pf = process.env.ProgramFiles || 'C:\\Program Files';
    const sys = process.env.SystemRoot || 'C:\\Windows';
    return [path.join(pf, 'PowerShell', '7', 'pwsh.exe'), path.join(sys, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')].find(exists) || null;
  }
  return onPath('pwsh');

  function onPath(name) {
    for (const dir of String(process.env.PATH || '').split(path.delimiter)) if (exists(path.join(dir, name))) return path.join(dir, name);
    return null;
  }
}

function onPathAny(names) {
  for (const n of names) {
    for (const dir of String(process.env.PATH || '').split(path.delimiter)) {
      const p = path.join(dir, n);
      try {
        if (fs.statSync(p).isFile()) return p;
      } catch {
        /* not here */
      }
    }
  }
  return null;
}

// How a tenant is reached from PowerShell, for one of its accounts.
function psConnection(tenant, account, partner) {
  const domains = tenantDomains(tenant);
  const onms = domains.find((d) => /\.onmicrosoft\.com$/i.test(d)) || '';
  return {
    upn: account.email,
    tenant: tenant.tenantId || tenant.domain || '',
    // Signing in with a partner (MSP) account: Exchange needs to be told which customer.
    partner: !!partner,
    org: onms || tenant.domain || '',
    spoAdmin: onms ? sharePointAdminUrl(onms) : '',
    // For checking PowerShell reached the right organisation.
    tid: /^[0-9a-f-]{36}$/i.test(tenant.tenantId || '') ? tenant.tenantId.toLowerCase() : '',
    initial: onms,
  };
}

// PowerShell signs in through TenantHop: the tenant's own isolated tab (signed in with its saved
// details, like a report), then short-lived access keys for Exchange and Graph for that tenant
// only, handed to the PowerShell window in environment variables. PowerShell then never shows
// its own sign-in or uses Windows' list of accounts, so each window is kept to its tenant.
// Returns { exo, graph, tid, initial } (any may be missing), or null if it couldn't.
async function psSignIn(tenant, accountId, { exchange, graph, scopes }) {
  if (!exchange && !graph) return null;
  const job = { cancelled: false, status: {} };
  const account = vault.account(tenant.id, accountId || undefined);
  let tab = mainTabFor(tenant.id, account && account.id);
  if (!tab) {
    openTenant(tenant.id, { accountId: account && account.id });
    tab = mainTabFor(tenant.id, account && account.id);
  }
  if (!tab) return null;
  send('ui:toast', { text: `Signing in to ${tenant.name} for PowerShell…` });
  await waitForSignIn(tab, job);
  const ses = session.fromPartition(tab.partition);
  const opts = { ses, parent: win, tenantName: tenant.name, tenant: reportAuthority(tenant), loginHint: account.email, allowPasskeys: signInFor(account).allowPasskeys, job, purpose: 'use PowerShell' };
  // Graph always: it says which organisation this is (for the check) and its .onmicrosoft.com name.
  const want = [...new Set(['User.Read', ...(graph ? scopes : [])])].map((x) => `https://graph.microsoft.com/${x}`);
  const g = await reportSignIn.getToken('graph', { ...opts, scope: [...want, 'openid', 'profile'].join(' ') });
  const out = { tid: g.tid || '', graph: graph ? g.accessToken : '' };
  try {
    const r = await net.fetch('https://graph.microsoft.com/v1.0/organization?$select=id,verifiedDomains', { headers: { Authorization: `Bearer ${g.accessToken}` } });
    const j = await r.json();
    const o = (j.value || [])[0] || {};
    out.tid = o.id || out.tid;
    out.initial = ((o.verifiedDomains || []).find((d) => d.isInitial) || {}).name || '';
  } catch {
    /* the check uses the key's own tenant ID */
  }
  if (exchange) {
    try {
      out.exo = (await reportSignIn.getToken('exchange', { ...opts, tenant: out.tid || opts.tenant })).accessToken;
    } catch {
      out.exo = ''; // PowerShell signs in to Exchange itself
    }
  }
  return out;
}

function psScript({ tenantId, accountId, taskId, values, services, graphScopes, partner, others, logFile = '', signins = null }) {
  if (Array.isArray(others) && others.length) return psBulkScript([{ tenantId, accountId, partner }, ...others], taskId, values, logFile, signins);
  const tenant = vault.get(tenantId);
  const unclear = cannotIdentify(tenant, vault.list());
  if (unclear) throw Object.assign(new Error('PS_UNCLEAR'), { detail: unclear.replace('run the report again', 'try again') });
  const account = vault.account(tenantId, accountId || undefined);
  if (!account || !account.email) throw Object.assign(new Error('PS_BAD_INPUT'), { detail: 'This tenant has no admin account saved. Add one with Edit.' });
  const conn = psConnection(tenant, account, partner);
  const si = signins && signins[0];
  if (si) Object.assign(conn, { env: 'TH_0', tid: si.tid || conn.tid, initial: si.initial || conn.initial });
  const script = powershell.buildScript({
    tenantName: tenant.name,
    conn,
    taskId,
    values,
    services,
    graphScopes: Array.isArray(graphScopes) ? graphScopes : String(graphScopes || '').split(/[\s,;]+/).filter(Boolean),
    logFile,
  });
  return { script, tenant, account };
}

// One window running a job for several tenants in turn (each with its own sign-in).
function psBulkScript(list, taskId, values, logFile = '', signins = null) {
  const seen = new Set();
  const targets = [];
  for (const x of list.slice(0, 50)) {
    if (!x || seen.has(x.tenantId)) continue;
    seen.add(x.tenantId);
    const tenant = vault.get(x.tenantId);
    const unclear = cannotIdentify(tenant, vault.list());
    if (unclear) throw Object.assign(new Error('PS_UNCLEAR'), { detail: `${tenant.name}: ${unclear.replace('run the report again', 'try again')}` });
    const account = vault.account(x.tenantId, x.accountId || undefined);
    if (!account || !account.email) throw Object.assign(new Error('PS_BAD_INPUT'), { detail: `${tenant.name} has no admin account saved. Add one with Edit.` });
    const conn = psConnection(tenant, account, x.partner);
    const si = signins && signins[targets.length];
    if (si) Object.assign(conn, { env: `TH_${targets.length}`, tid: si.tid || conn.tid, initial: si.initial || conn.initial });
    targets.push({ tenant, tenantName: tenant.name, conn });
  }
  const script = powershell.buildBulkScript({ targets, taskId, values, logFile });
  return { script, tenant: targets[0].tenant, account: {}, many: targets.map((t) => t.tenant) };
}

// Opens a PowerShell window running the script. It stays open for more commands.
// PowerShell job logs: each window writes what it did to a file here, which TenantHop reads
// into Activity (the window can't talk to TenantHop directly).
const psLogDir = () => path.join(app.getPath('userData'), 'ps-log');

async function openPowerShell(opts) {
  // Checked first (tenant, account, job), before anything signs in.
  psScript({ ...opts, logFile: '' });
  // Sign in through TenantHop for each tenant, one after another (see psSignIn). A tenant that
  // can't be signed in to this way (a partner account, or the sign-in didn't work) signs in in
  // PowerShell instead, without Windows' account list.
  const need = powershell.needsOf(opts);
  const targets = [{ tenantId: opts.tenantId, accountId: opts.accountId, partner: opts.partner }, ...(Array.isArray(opts.others) ? opts.others : [])];
  const signins = [];
  const env = {};
  for (const [i, t] of targets.slice(0, 50).entries()) {
    let si = null;
    if (!t.partner && (need.services.includes('exchange') || need.services.includes('graph'))) {
      try {
        si = await psSignIn(vault.get(t.tenantId), t.accountId, { exchange: need.services.includes('exchange'), graph: need.services.includes('graph'), scopes: need.scopes });
      } catch (e) {
        send('ui:toast', { kind: 'error', text: `${vault.get(t.tenantId).name}: TenantHop couldn't sign in for PowerShell (${e.detail || e.message}), so PowerShell will ask.` });
      }
    }
    signins.push(si);
    if (si && si.exo) env[`TH_${i}_EXO`] = si.exo;
    if (si && si.graph) env[`TH_${i}_GRAPH`] = si.graph;
  }
  opts = { ...opts, signins };
  // Activity entries first, so the window's log can be filed under them.
  const pre = psScript({ ...opts, logFile: '' });
  const task = opts.taskId ? powershell.taskById(opts.taskId) : null;
  let ids = [];
  try {
    ids = (pre.many || [pre.tenant]).map((t) => vault.activityStart(t.id, `${t.name} (PowerShell${task ? `: ${task.title}` : ''})`));
  } catch {
    /* best-effort */
  }
  let logFile = '';
  if (ids.length) {
    try {
      fs.mkdirSync(psLogDir(), { recursive: true, mode: 0o700 });
      const name = crypto.randomBytes(8).toString('hex');
      fs.writeFileSync(path.join(psLogDir(), `${name}.ids`), JSON.stringify(ids), { mode: 0o600 });
      logFile = path.join(psLogDir(), `${name}.jsonl`);
    } catch {
      logFile = '';
    }
  }
  const { script, tenant, account, many } = logFile ? psScript({ ...opts, logFile }) : pre;
  const exe = findPowerShell();
  if (!exe) throw new Error('PS_NOT_FOUND');
  const args = ['-NoExit', '-NoLogo', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', powershell.encode(script)];
  let child;
  if (process.platform === 'win32') {
    // The script goes in a temporary .ps1 (no password in it; it deletes itself once read),
    // and cmd's "start" opens it in a new console window.
    const file = path.join(app.getPath('temp'), `tenanthop-ps-${crypto.randomBytes(6).toString('hex')}.ps1`);
    fs.writeFileSync(file, powershell.scriptFile(script), 'utf8');
    const how = powershell.windowsLaunch(exe, file);
    // The access keys go to the window in its environment only, never into a file.
    child = spawn(how.command, how.args, { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true, env: { ...process.env, ...env } });
    child.on('exit', (code) => {
      if (code) send('ui:toast', { kind: 'error', text: `PowerShell didn't open (Windows said ${code}).` });
    });
    // If PowerShell never ran it, don't leave it lying about.
    setTimeout(() => fs.rm(file, { force: true }, () => {}), 2 * 60 * 1000).unref();
  } else {
    const terms = [
      ['x-terminal-emulator', ['-e']],
      ['gnome-terminal', ['--']],
      ['konsole', ['-e']],
      ['xfce4-terminal', ['-x']],
      ['xterm', ['-e']],
    ];
    const found = terms.map(([n, a]) => [onPathAny([n]), a]).find(([p]) => p);
    if (!found) throw new Error('PS_NO_TERMINAL');
    child = spawn(found[0], [...found[1], exe, ...args], { detached: true, stdio: 'ignore', env: { ...process.env, ...env } });
  }
  child.on('error', () => send('ui:toast', { kind: 'error', text: "PowerShell didn't start." }));
  child.unref();
  // Signed in already: no password needed in PowerShell, so it isn't copied.
  if (opts.copyPassword && account.password && account.method !== 'passkey' && !signins.some((x) => x && (x.exo || x.graph))) copyTemporarily(account.password);
  // In the activity log: a moment until the window's log says more (read in by importPsLogs).
  try {
    for (const id of ids) vault.activityEnd(id);
  } catch {
    /* best-effort */
  }
  void tenant;
  void many;
  const signedIn = signins.filter((x) => x && (x.exo || x.graph)).length;
  return { exe: path.basename(exe), signedIn, copied: !signedIn && !!(opts.copyPassword && account.password && account.method !== 'passkey') };
}

// Reads PowerShell job logs into Activity. A window may still be running, so a log is read
// again each time until it's a day old, then removed.
function importPsLogs() {
  if (!vault.isUnlocked) return 0;
  let names = [];
  try {
    names = fs.readdirSync(psLogDir());
  } catch {
    return 0;
  }
  let changed = 0;
  for (const n of names) {
    const m = /^([0-9a-f]{16})\.ids$/.exec(n);
    if (!m) continue;
    const idsFile = path.join(psLogDir(), n);
    const logFile = path.join(psLogDir(), `${m[1]}.jsonl`);
    try {
      const ids = JSON.parse(fs.readFileSync(idsFile, 'utf8'));
      const age = Date.now() - fs.statSync(idsFile).mtimeMs;
      let text = '';
      try {
        text = fs.readFileSync(logFile, 'utf8');
      } catch {
        /* nothing written yet */
      }
      const st = (() => {
        try {
          return fs.statSync(logFile).mtimeMs;
        } catch {
          return 0;
        }
      })();
      if (text && st !== psLogSeen.get(n)) {
        psLogSeen.set(n, st);
        const lines = text
          .split(/\r?\n/)
          .filter(Boolean)
          .map((l) => {
            try {
              const o = JSON.parse(l.replace(/^\uFEFF/, ''));
              return { at: Date.parse(o.at), t: Number(o.t) || 0, kind: String(o.kind || ''), text: String(o.text || '') };
            } catch {
              return null;
            }
          })
          .filter(Boolean);
        ids.forEach((id, i) => {
          const mine = lines.filter((l) => l.t === i);
          if (mine.length && vault.activitySetLog(id, mine)) changed++;
        });
      }
      if (age > 24 * 60 * 60 * 1000) {
        fs.rmSync(idsFile, { force: true });
        fs.rmSync(logFile, { force: true });
        psLogSeen.delete(n);
      }
    } catch {
      /* try again next time */
    }
  }
  if (changed) send('ps:result', {});
  return changed;
}
const psLogSeen = new Map();
setInterval(() => importPsLogs(), 20 * 1000).unref();

// Scripts PowerShell never got to (TenantHop closed within the two minutes, say).
function removeOldPsScripts() {
  try {
    const dir = app.getPath('temp');
    for (const f of fs.readdirSync(dir)) {
      if (!/^tenanthop-ps-[0-9a-f]{12}\.ps1$/.test(f)) continue;
      const p = path.join(dir, f);
      if (Date.now() - fs.statSync(p).mtimeMs > 10 * 60 * 1000) fs.rmSync(p, { force: true });
    }
  } catch {
    /* best-effort */
  }
}

function openUser({ tenantId, accountId, kind, id, address }) {
  const page = userPageFor({ kind, id });
  if (page.copy && address) clipboard.writeText(String(address).slice(0, 320));
  openTenant(tenantId, { url: page.url, accountId });
  return { where: page.where, copied: page.copy && !!address };
}

function selectTabByNumber(n) {
  // Ctrl+1 is the "All tenants" tab, Ctrl+2 the first tenant tab... Ctrl+9 the last tab.
  const ids = [null, ...tabs.keys()];
  selectTab(n === 9 ? ids[ids.length - 1] : ids[n - 1] === undefined ? activeTabId : ids[n - 1]);
}

// Right-click menu for a tenant in the list.
// Menu actions report problems in the status bar instead of Electron's error box.
function safely(fn) {
  return () => {
    try {
      fn();
    } catch (e) {
      send('ui:toast', { kind: 'error', text: e && e.message === 'NOT_FOUND' ? 'That tenant no longer exists.' : `Something went wrong: ${e && e.message}` });
    }
  };
}

function showTenantMenu(id, x, y, count = 1) {
  const t = vault.get(id);
  const open = !!mainTabFor(id);
  const act = (action) => () => send('ui:tenant-action', { id, action });
  const accounts = t.accounts || [];
  const many = accounts.length > 1;
  const accName = (a) => `${a.label || a.email || 'Account'}${a.label && a.email ? ` (${a.email})` : ''}`;
  const copyItem = (what, a) => ({
    label: many ? accName(a) : what === 'email' ? 'Copy email' : 'Copy password',
    enabled: what === 'email' ? !!a.email : !!a.password,
    click: safely(() => {
      copyTemporarily(what === 'email' ? a.email : a.password);
      send('ui:toast', { kind: 'info', text: what === 'email' ? 'Email copied.' : `Password copied. It will be cleared in ${CLIPBOARD_CLEAR_MS / 1000} seconds.` });
    }),
  });
  const items = [
    many
      ? {
          label: 'Sign in as',
          submenu: accounts.map((a) => ({ label: `${accName(a)}${mainTabFor(id, a.id) ? '  (open)' : ''}`, click: safely(() => openTenant(id, { accountId: a.id })) })),
        }
      : { label: open ? 'Switch to tab' : 'Sign in', click: safely(() => openTenant(id)) },
    { label: 'Open in', submenu: portalLinks(portalDomain(t)).map((p) => ({ label: p.label, click: safely(() => openTenantAt(id, p.key)) })) },
    { label: 'Check mail domains', click: act('mailcheck') },
    reportJobs.has(id)
      ? { label: 'Report running…', enabled: false }
      : { label: 'Run report', click: safely(() => startReport(id)) },
    { type: 'separator' },
    ...(many
      ? [
          { label: 'Copy email', submenu: accounts.map((a) => copyItem('email', a)) },
          { label: 'Copy password', submenu: accounts.map((a) => copyItem('password', a)) },
        ]
      : [copyItem('email', accounts[0] || { email: t.email, password: t.password }), copyItem('password', accounts[0] || { email: t.email, password: t.password })]),
    { type: 'separator' },
    { label: 'Tenant page', click: act('page') },
    { label: t.favourite ? 'Remove from favourites' : 'Add to favourites', click: act('favourite') },
    { label: 'PowerShell…', click: act('powershell') },
    { label: 'Edit…', click: act('edit') },
    { label: count > 1 ? `Delete ${Math.min(Number(count) || 1, 9999)} tenants` : 'Delete', click: act('delete') },
  ];
  Menu.buildFromTemplate(items).popup({ window: win, x: Math.round(x), y: Math.round(y) });
}

// ---------------------------------------------------------------- activity log

const sessionLog = new Map(); // tenant session (partition) -> activity entry id
const pendingEnds = []; // sessions that closed while TenantHop was locked

function startActivity(partition, tenantId, name) {
  try {
    sessionLog.set(partition, vault.activityStart(tenantId, name));
  } catch {
    /* activity is best-effort; never block signing in */
  }
}

function endActivity(partition, at = Date.now()) {
  const id = sessionLog.get(partition);
  if (!id) return;
  sessionLog.delete(partition);
  if (vault && vault.isUnlocked) {
    try {
      vault.activityEnd(id, at);
    } catch {
      /* best-effort */
    }
  } else {
    pendingEnds.push({ id, at });
  }
}

function flushActivity() {
  if (!vault || !vault.isUnlocked) return;
  try {
    while (pendingEnds.length) {
      const { id, at } = pendingEnds.shift();
      vault.activityEnd(id, at);
    }
    vault.closeDanglingActivity(new Set(sessionLog.values()));
  } catch {
    /* best-effort */
  }
}

// Extra tab in the same tenant session (pop-up links and the Admin centres menu).
function openChildTab(parent, url) {
  const child = createTabView({
    tenantId: parent.tenantId,
    name: parent.name,
    partition: parent.partition,
    parentId: parent.parentId || parent.id,
    url,
    creds: null,
    allowPasskeys: parent.allowPasskeys,
    accountId: parent.accountId,
    accountLabel: parent.accountLabel,
    passkey: parent.passkey,
  });
  selectTab(child.id);
  return child;
}

// "Sign in again": signs this tenant out completely, then signs in fresh with auto-fill.
async function signInAgain(id) {
  const tab = tabs.get(id);
  if (!tab || tab.view.webContents.isDestroyed()) return;
  const tenant = vault.get(tab.tenantId);
  let account = null;
  try {
    account = vault.account(tab.tenantId, tab.accountId);
  } catch {
    account = vault.account(tab.tenantId); // that account was removed: use the main one
  }
  const sign = signInFor(account);
  // Whether a page may use passkeys is fixed when its tab is made. If that changed (the
  // account was switched to or from passkey sign-in), sign in again in a fresh tab instead.
  if (!!sign.allowPasskeys !== !!tab.allowPasskeys) {
    for (const t of [...tabs.values()].filter((x) => x.partition === tab.partition)) await closeTab(t.id);
    openTenant(tab.tenantId, { accountId: account ? account.id : undefined });
    return;
  }
  // If the tab's account was removed, it now signs in as the main account: say so.
  tab.accountId = account ? account.id : null;
  tab.accountLabel = accountLabelOf(tenant, account);
  for (const t of tabs.values()) {
    if (t.partition !== tab.partition) continue;
    t.accountId = tab.accountId;
    t.accountLabel = tab.accountLabel;
    t.passkey = sign.passkey;
  }
  await wipeSession(tab.partition);
  setCreds(tab, sign.creds);
  layoutViews();
  pushTabs();
  tab.view.webContents.loadURL(tenant.startUrl || DEFAULT_START_URL).catch(() => {});
}

function zoomTab(tab, action) {
  const wc = tab.view.webContents;
  if (wc.isDestroyed()) return;
  if (action === 'in') tab.zoom = Math.min(ZOOM_MAX, tab.zoom + 0.5);
  else if (action === 'out') tab.zoom = Math.max(ZOOM_MIN, tab.zoom - 0.5);
  else tab.zoom = 0;
  wc.setZoomLevel(tab.zoom);
  pushTabs();
}

function showPortalsMenu(id, x, y) {
  const tab = tabs.get(id);
  if (!tab) return;
  let domain = '';
  try {
    domain = portalDomain(vault.get(tab.tenantId));
  } catch {
    /* tenant deleted meanwhile */
  }
  const items = portalLinks(domain).map((p) => ({ label: p.label, click: safely(() => openChildTab(tab, p.url)) }));
  Menu.buildFromTemplate(items).popup({ window: win, x: Math.round(x), y: Math.round(y) });
}

async function wipeSession(partition) {
  const ses = session.fromPartition(partition);
  try {
    await ses.clearStorageData();
    await ses.clearCache();
    await ses.clearAuthCache();
    await ses.clearHostResolverCache();
  } catch {
    /* session already gone */
  }
}

async function closeTab(id) {
  const tab = tabs.get(id);
  if (!tab) return;
  tabs.delete(id);
  clearTimeout(tab.credsTimer);
  clearInterval(tab.rejectTimer);
  tab.creds = null;
  try {
    win.contentView.removeChildView(tab.view);
  } catch {
    /* window closing */
  }
  if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close();

  // A tenant's sign-in is wiped once its last tab (including pop-out tabs) closes.
  const stillUsed = [...tabs.values()].some((t) => t.partition === tab.partition);
  if (!stillUsed) {
    endActivity(tab.partition);
    await wipeSession(tab.partition);
  }

  if (activeTabId === id) {
    const order = [...tabs.values()];
    const parent = tab.parentId && tabs.get(tab.parentId);
    selectTab(parent ? parent.id : order.length ? order[order.length - 1].id : null);
  } else {
    pushTabs();
  }
}

async function closeAllTabs() {
  for (const id of [...tabs.keys()]) await closeTab(id);
}

function cycleTab(dir) {
  const ids = [null, ...tabs.keys()];
  const i = ids.indexOf(activeTabId);
  selectTab(ids[(i + dir + ids.length) % ids.length]);
}

// ---------------------------------------------------------------- clipboard

let clipTimer = null;
let lastCopied = null;

function copyTemporarily(text) {
  clipboard.writeText(text);
  lastCopied = text;
  clearTimeout(clipTimer);
  clipTimer = setTimeout(clearOurClipboard, CLIPBOARD_CLEAR_MS);
}

function clearOurClipboard() {
  if (lastCopied !== null && clipboard.readText() === lastCopied) clipboard.clear();
  lastCopied = null;
}

// ---------------------------------------------------------------- backups

// A backup of everything: the vault, the settings (encrypted with the vault's key) and copies of
// the saved reports, then all of it to the second folder if one is set.
function fullBackup(reason) {
  backups.setDir(backupDir());
  const extra = vault.isUnlocked ? { settings: c.encryptJSON(fullExport.settingsForExport(settings), vault.key) } : {};
  const file = backups.create(vault.snapshot(), reason, new Date(), extra);
  backups.syncReports(path.join(dataDir, 'reports'));
  const copy = settings.backupCopyDir;
  if (copy) {
    try {
      backups.mirror(copy);
    } catch (e) {
      send('ui:toast', { kind: 'error', text: `Backup saved, but couldn't be copied to ${copy}: ${e.message}` });
    }
  }
  return file;
}

function runBackupIfDue(reason = 'weekly') {
  try {
    if (vault && vault.exists() && backups.isDue()) {
      fullBackup(reason);
      send('backups:changed');
    }
  } catch (e) {
    send('ui:toast', { kind: 'error', text: `Automatic backup failed: ${e.message}` });
  }
}

/**
 * What a backup holds, for choosing what to bring back: counts, and what's missing here.
 */
function inspectBackup(file) {
  backups.setDir(backupDir());
  const body = backups.readBody(file);
  const { data } = vault.openSnapshot(body.snapshot);
  const here = vault.fullData();
  const key = (t) => `${String(t.name || '').toLowerCase()}|${String(t.email || '').toLowerCase()}|${String(t.tenantId || '').toLowerCase()}`;
  const ours = new Set(here.tenants.map(key));
  const live = data.tenants.filter((t) => !t.deletedAt);
  const reportIds = backups.reportIds();
  const have = new Set(reports.list().map((m) => m.id));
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
  backups.setDir(backupDir());
  const body = backups.readBody(file);
  const { data, key } = vault.openSnapshot(body.snapshot);
  // A safety copy first, like a full restore.
  fullBackup('before restore');
  const merged = vault.mergeFull(data, Date.now(), { tenants: !!parts.tenants, accepted: !!parts.accepted, activity: !!parts.activity });
  let reportsBack = 0;
  if (parts.reports) {
    const from = new ReportStore(backups.reportsDir, () => key);
    const have = new Set(reports.list().map((m) => m.id));
    for (const id of backups.reportIds()) {
      if (have.has(id)) continue;
      const p = from.rawParts(id);
      if (!p) continue;
      try {
        if (reports.saveRaw({ ...p, meta: { ...p.meta, tenantId: merged.idMap[p.meta.tenantId] || p.meta.tenantId } })) reportsBack++;
      } catch {
        /* a damaged copy is skipped */
      }
    }
    if (reportsBack) send('reports:changed', {});
  }
  let settingsBack = false;
  if (parts.settings && body.settings) {
    const old = c.decryptJSON(body.settings, key);
    for (const k of fullExport.SETTINGS) {
      if (old[k] === undefined) continue;
      if (k === 'backupDir') continue; // the backups being restored from stay where they are
      settings[k] = old[k];
    }
    if (settings.weekly && settings.weekly.folder && !isWritable(settings.weekly.folder)) settings.weekly = { ...settings.weekly, folder: '' };
    saveSettings();
    nativeTheme.themeSource = settings.theme || 'system';
    settingsBack = true;
  }
  key.fill(0);
  return { tenants: merged.added, accepted: parts.accepted ? merged.matched : 0, activity: merged.activity, reports: reportsBack, settings: settingsBack, state: appState() };
}

// ---------------------------------------------------------------- locking

function lockApp() {
  if (!vault || !vault.isUnlocked || !vault.needsPassword()) return;
  cancelReports();
  closeReportWindows();
  vault.lock();
  viewsHidden = true;
  layoutViews();
  send('app:locked');
}

function startAutoLockWatch() {
  setInterval(() => {
    const mins = Number(settings.autoLockMinutes) || 0;
    if (mins > 0 && vault && vault.isUnlocked && vault.needsPassword() && powerMonitor.getSystemIdleTime() >= mins * 60) {
      lockApp();
    }
  }, 30 * 1000);
  powerMonitor.on('lock-screen', lockApp);
}

// ---------------------------------------------------------------- idle tabs

function startIdleWatch() {
  setInterval(() => {
    const groups = idleGroupsToClose([...tabs.values()], Number(settings.idleCloseHours) || 0);
    for (const partition of groups) {
      const group = [...tabs.values()].filter((t) => t.partition === partition);
      if (!group.length) continue;
      const name = group[0].name;
      Promise.all(group.map((t) => closeTab(t.id))).then(() =>
        send('ui:toast', { kind: 'info', text: `Closed "${name}" after ${settings.idleCloseHours} hour${settings.idleCloseHours === 1 ? '' : 's'} unused. Its sign-in was cleared.` })
      );
    }
  }, 60 * 1000);
}

// ---------------------------------------------------------------- updates

let latestUpdate = null;

let lastUpdateCheck = null; // { at, ok } shown in Settings
let lastGoodCheckAt = 0;
let checkInFlight = null;

async function checkForUpdates({ manual = false } = {}) {
  if (!manual && !settings.checkUpdates) return null;
  if (checkInFlight) return checkInFlight; // one check at a time
  checkInFlight = (async () => {
    try {
      latestUpdate = await updates.checkLatest(app.getVersion(), (url, opts) => net.fetch(url, opts));
      lastUpdateCheck = { at: Date.now(), ok: true };
      lastGoodCheckAt = Date.now();
    } catch {
      lastUpdateCheck = { at: Date.now(), ok: false };
      send('app:update-check', lastUpdateCheck);
      if (manual) throw new Error('UPDATE_CHECK_FAILED');
      return null;
    }
    send('app:update-check', lastUpdateCheck);
    if (latestUpdate) {
      // Can this copy install it by itself? (Not the .deb: that needs sudo.)
      latestUpdate.canInstall = !!updates.pickAsset(latestUpdate.assets, process.platform, { appImage: process.env.APPIMAGE });
      send('app:update', latestUpdate);
    }
    return latestUpdate;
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
    if (lastUpdateCheck && !lastUpdateCheck.ok && now - lastUpdateCheck.at >= 5 * 60 * 1000) checkForUpdates();
    else if (lastGoodCheckAt && now - lastGoodCheckAt >= 6 * 60 * 60 * 1000) checkForUpdates();
  }, 60 * 1000);
  if (win) {
    win.on('focus', () => {
      if (Date.now() - lastGoodCheckAt >= 60 * 60 * 1000) checkForUpdates();
    });
  }
  powerMonitor.on('resume', () => setTimeout(() => checkForUpdates(), 15 * 1000));
}

let installing = false;

// ---------------------------------------------------------------- what's new

let pendingWhatsNew = null; // shown once after TenantHop has been updated

function loadChangelog() {
  try {
    return JSON.parse(fs.readFileSync(path.join(__dirname, 'changelog.json'), 'utf8'));
  } catch {
    return [];
  }
}

function noteVersionAfterStart() {
  const current = app.getVersion();
  if (!settingsExisted) {
    // Brand-new install: nothing to announce.
  } else if (settings.lastVersion !== current) {
    // Updated. Versions before 1.1.4 didn't record lastVersion, so it may be missing.
    const from = settings.lastVersion && updates.isNewer(current, settings.lastVersion) ? settings.lastVersion : null;
    const entries = updates.changesSince(loadChangelog(), from, current);
    if (entries.length) pendingWhatsNew = { version: current, entries };
  }
  settings.lastVersion = current;
  saveSettings();
}

// Downloads the new version, checks it, then installs it and restarts TenantHop.
async function installUpdate() {
  if (!latestUpdate) throw new Error('NO_UPDATE');
  if (installing) return;
  const asset = updates.pickAsset(latestUpdate.assets, process.platform, { appImage: process.env.APPIMAGE });
  if (!asset || !app.isPackaged) {
    await shell.openExternal(latestUpdate.url); // e.g. the .deb: install it by hand
    return { opened: true };
  }
  installing = true;
  try {
    const dest = path.join(app.getPath('temp'), 'TenantHop-update', path.basename(asset.name));
    await updates.downloadAsset(asset, dest, (url, opts) => net.fetch(url, opts), (percent) => send('app:update-progress', { percent }));
    send('app:update-progress', { percent: 100, installing: true });
    await closeAllTabs(); // wipes every tenant sign-in first
    clearOurClipboard();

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
    send('app:update-progress', { failed: true });
    throw new Error(e && /^UPDATE_/.test(e.message) ? e.message : 'UPDATE_INSTALL_FAILED');
  }
}

// ---------------------------------------------------------------- tenant reports

const reportJobs = new Map(); // tenantId -> running job
const reportWindows = new Set();
let reports = null; // ReportStore, set up when the app starts
const SIGNED_IN_WAIT_MS = 10 * 60 * 1000;

function reportProgress(job, patch) {
  Object.assign(job.status, patch);
  send('report:progress', { ...job.status });
}

function runningReports() {
  return [...reportJobs.values()].map((j) => ({ ...j.status }));
}

// Waits until the tenant's tab has finished signing in (you may be doing MFA).
function waitForSignIn(tab, job) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    let steady = 0;
    const timer = setInterval(() => {
      const wc = tab.view.webContents;
      if (job.cancelled) return done(reject, new Error('REPORT_CANCELLED'));
      if (!tabs.has(tab.id) || wc.isDestroyed()) return done(reject, new Error('REPORT_TAB_CLOSED'));
      if (Date.now() - started > SIGNED_IN_WAIT_MS) return done(reject, new Error('REPORT_SIGNIN_TIMEOUT'));
      const url = wc.getURL();
      const ready = /^https:\/\//.test(url) && !autofill.isLoginUrl(url) && !wc.isLoading();
      steady = ready ? steady + 1 : 0;
      if (steady >= 3) done(resolve);
    }, 500);
    function done(fn, v) {
      clearInterval(timer);
      fn(v);
    }
  });
}

// Up to REPORT_PARALLEL reports run at once, in the order asked for. Each one's sign-in
// (which may need you for MFA or a sign-in window) takes its turn, one tenant at a time;
// once signed in, reading the tenant runs alongside the others.
const REPORT_PARALLEL = 3;
const reportQueue = [];
let reportsRunning = 0;
let signInTurn = Promise.resolve(); // the sign-ins, one after another
let signInBusy = false;
let signInWaiting = 0; // reports queued for their sign-in turn

// Runs fn when no other report is signing in. Cancelling while waiting stops at once.
function inSignInTurn(job, fn) {
  if (signInBusy || signInWaiting) reportProgress(job, { state: 'signin', step: 'Waiting for the sign-in before it' });
  signInWaiting++;
  let leave;
  const cancelled = new Promise((_, reject) => (leave = reject));
  job.abort = () => leave(new Error('REPORT_CANCELLED'));
  const turn = signInTurn.then(async () => {
    signInWaiting--;
    if (job.cancelled) throw new Error('REPORT_CANCELLED');
    job.abort = null;
    signInBusy = true;
    try {
      return await fn();
    } finally {
      signInBusy = false;
    }
  });
  signInTurn = turn.catch(() => {});
  return Promise.race([turn, cancelled]);
}

function startReport(tenantId, opts = {}) {
  if (reportJobs.has(tenantId)) {
    if (opts.many || opts.weekly) reportJobs.get(tenantId).alone = false;
    if (opts.weekly && !reportJobs.get(tenantId).weekly) {
      reportJobs.get(tenantId).weekly = true;
      weeklyPending++;
    }
    return reportJobs.get(tenantId).status;
  }
  const tenant = vault.get(tenantId);
  const waiting = reportsRunning >= REPORT_PARALLEL || reportQueue.length > 0;
  const job = {
    tenantId,
    cancelled: false,
    abort: null,
    status: { tenantId, name: tenant.name, state: waiting ? 'queued' : 'signin', step: waiting ? 'Waiting for the reports before it' : 'Signing in', done: 0, total: 1, startedAt: Date.now() },
  };
  if (opts.weekly) {
    job.weekly = true;
    weeklyPending++;
  }
  // A report opens by itself only when it ran on its own: not one of several started together,
  // and no other report started while it was running.
  job.alone = !opts.many && !opts.weekly && reportJobs.size === 0;
  for (const other of reportJobs.values()) other.alone = false;
  reportJobs.set(tenantId, job);
  reportQueue.push(job);
  send('report:progress', { ...job.status });
  pumpReports();
  return job.status;
}

// Several tenants at once (from the Reports page).
function startReports(ids, opts = {}) {
  const list = (Array.isArray(ids) ? ids : []).filter((id) => typeof id === 'string');
  return list.map((id) => {
    try {
      return startReport(id, { ...opts, many: opts.many || list.length > 1 });
    } catch (e) {
      return { tenantId: id, state: 'failed', error: e.message };
    }
  });
}

function pumpReports() {
  while (reportsRunning < REPORT_PARALLEL && reportQueue.length) runJob(reportQueue.shift());
}

async function runJob(job) {
  reportsRunning++;
  try {
    if (job.cancelled) throw new Error('REPORT_CANCELLED');
    reportProgress(job, { state: 'signin', startedAt: Date.now() });
    const meta = await runReport(job, vault.get(job.tenantId));
    reportProgress(job, { state: 'done', step: 'Ready', reportId: meta.id });
    batchDone++;
    const urgent = (meta.summary && meta.summary.urgent) || [];
    if (urgent.length) notify(`${meta.tenantName}: ${urgent.length} change${urgent.length === 1 ? '' : 's'} to check`, urgent.join('\n'), { tenantId: meta.tenantId, always: true });
    if (job.weekly) {
      weeklyMade++;
      await saveWeeklyClientPdf(meta);
    }
    // Only a report run on its own opens by itself; with several, they're on the Reports page.
    if (job.alone) {
      try {
        openReportWindow(meta.id);
      } catch {
        /* it's saved; it can be opened from the Reports page */
      }
    }
  } catch (e) {
    let code = e && /^REPORT_/.test(e.message) ? e.message : 'REPORT_FAILED';
    if (code === 'REPORT_SIGNIN_CANCELLED' || job.cancelled) code = 'REPORT_CANCELLED'; // closing the sign-in window = cancel
    reportProgress(job, { state: code === 'REPORT_CANCELLED' ? 'cancelled' : 'failed', error: code, detail: (e && e.detail) || (code === 'REPORT_FAILED' ? String(e && e.message) : '') });
  } finally {
    job.abort = null;
    reportJobs.delete(job.tenantId);
    reportsRunning--;
    if (job.weekly) weeklyJobEnded();
    else if (!reportJobs.size && batchDone > 1) notify('Reports ready', `${batchDone} reports are ready on the Reports page.`);
    if (!reportJobs.size) batchDone = 0;
    pumpReports();
  }
}

// ---- desktop notifications (Settings → Reports): only when TenantHop isn't in front, except
// for the weekly run, which is usually left to itself.
function notify(title, body, { tenantId = '', always = false } = {}) {
  if (settings.notifications === false) return;
  if (!always && win && !win.isDestroyed() && win.isFocused() && !win.isMinimized()) return;
  try {
    if (!Notification.isSupported()) return;
    const n = new Notification({ title, body: String(body || '').slice(0, 250), silent: false });
    n.on('click', () => {
      if (!win || win.isDestroyed()) return;
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
      if (tenantId) send('ui:tenant-action', { id: tenantId, action: 'page' });
    });
    n.show();
  } catch {
    /* notifications are a nicety */
  }
}

let batchDone = 0; // reports finished since the queue was last empty (for "N reports ready")

// ---- weekly reports: saving the PDFs to a folder (Settings → Reports)
let weeklyPending = 0; // weekly reports still queued or running
let weeklyMade = 0; // weekly reports done in this batch

// When the last weekly report of a batch ends (done, failed or cancelled), the overview is saved.
function weeklyJobEnded() {
  weeklyPending = Math.max(0, weeklyPending - 1);
  if (weeklyPending) return;
  if (weeklyMade && !(settings.weekly && settings.weekly.folder)) notify('Weekly reports done', `${weeklyMade} report${weeklyMade === 1 ? ' is' : 's are'} ready. The Overview shows what to look at.`, { always: true });
  if (weeklyMade) saveWeeklyOverviewPdf();
  weeklyMade = 0;
}

function weeklyFolderToday() {
  const dir = settings.weekly && settings.weekly.folder;
  if (!dir) return null;
  const d = new Date();
  const out = path.join(dir, `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
  fs.mkdirSync(out, { recursive: true });
  return out;
}

async function saveWeeklyClientPdf(meta) {
  try {
    const dir = weeklyFolderToday();
    if (!dir || !meta.summary || !Array.isArray(meta.summary.baseline)) return;
    await htmlToPdf(renderClient(meta, clientOptions(meta)), path.join(dir, reportFileName(meta).replace(/\.html$/, ' - summary.pdf')));
  } catch (e) {
    send('ui:toast', { kind: 'error', text: `The weekly summary for ${meta.tenantName} couldn't be saved: ${e.message}` });
  }
}

async function saveWeeklyOverviewPdf() {
  try {
    const dir = weeklyFolderToday();
    if (!dir) return;
    await htmlToPdf(overviewHtml(), path.join(dir, 'Client security overview.pdf'), { landscape: true });
    send('ui:toast', { kind: 'info', text: `Weekly reports done. The PDFs are in ${dir}.` });
    notify('Weekly reports done', `The overview and client summaries are in ${dir}.`, { always: true });
  } catch (e) {
    send('ui:toast', { kind: 'error', text: `The weekly overview couldn't be saved: ${e.message}` });
  }
}

async function runReport(job, tenant) {
  const unclear = cannotIdentify(tenant, vault.list());
  if (unclear) throw Object.assign(new Error('REPORT_WRONG_TENANT'), { detail: unclear });
  const signedIn = await inSignInTurn(job, () => reportSignInFor(job, tenant));
  return collectReport(job, tenant, signedIn);
}

// The part that may need you: the tenant's tab signed in, then permission for Graph and
// Exchange. Only one report does this at a time.
async function reportSignInFor(job, tenant) {
  reportProgress(job, { state: 'signin', step: 'Signing in' });
  // Use the main account's tab, or another account's tab that is already signed in,
  // opening the main account (and signing in with auto-fill) if none is open.
  const main = (tenant.accounts || [])[0];
  let tab = (main && mainTabFor(tenant.id, main.id)) || mainTabFor(tenant.id);
  if (!tab) {
    openTenant(tenant.id, { accountId: main && main.id });
    tab = mainTabFor(tenant.id, main && main.id);
    reportProgress(job, { step: 'Waiting for you to finish signing in' });
  }
  await waitForSignIn(tab, job);
  if (job.cancelled) throw new Error('REPORT_CANCELLED');

  let account = null;
  try {
    account = vault.account(tenant.id, tab.accountId);
  } catch {
    account = main || null;
  }
  const loginHint = (account && account.email) || tenant.email;
  const ses = session.fromPartition(tab.partition);
  const authOpts = { ses, parent: win, tenantName: tenant.name, tenant: reportAuthority(tenant), loginHint, allowPasskeys: signInFor(account).allowPasskeys, job };
  reportProgress(job, { step: 'Getting permission to read the tenant' });
  let graphToken;
  try {
    graphToken = await reportSignIn.getToken('graph', authOpts);
  } catch (e) {
    // The saved tenant ID or domain isn't one Microsoft knows (AADSTS90002), for example a
    // website address saved as the domain. Sign in without naming the tenant instead:
    // Microsoft then works it out from the account.
    if (e.aadsts !== 'AADSTS90002' || authOpts.tenant === 'organizations' || job.cancelled) throw e;
    authOpts.tenant = 'organizations';
    graphToken = await reportSignIn.getToken('graph', authOpts);
  }
  let exoToken = null;
  let exchangeError = null;
  reportProgress(job, { step: 'Connecting to Exchange Online' });
  try {
    exoToken = await reportSignIn.getToken('exchange', { ...authOpts, tenant: graphToken.tid || authOpts.tenant });
  } catch (e) {
    if (e.message === 'REPORT_SIGNIN_CANCELLED' || job.cancelled) throw new Error('REPORT_CANCELLED');
    exchangeError = `Exchange Online could not be reached, so mailboxes and mail settings are not included. ${e.detail || ''}`.trim();
  }
  // Billing (who pays, the card, auto-renew) is optional: never asks you to sign in again for it.
  let billingToken = null;
  let billingError = null;
  if (!job.cancelled) {
    reportProgress(job, { step: 'Connecting to billing' });
    try {
      billingToken = await reportSignIn.getToken('billing', { ...authOpts, tenant: graphToken.tid || authOpts.tenant, quiet: true });
    } catch (e) {
      if (job.cancelled) throw new Error('REPORT_CANCELLED');
      billingError = `Billing couldn't be read, so who pays and auto-renew aren't included. ${e.detail || ''}`.trim();
    }
  }
  if (job.cancelled) throw new Error('REPORT_CANCELLED');
  return { graphToken, exoToken, exchangeError, billingToken, billingError, loginHint };
}

// Reading the tenant and saving the report. Runs alongside other reports.
async function collectReport(job, tenant, { graphToken, exoToken, exchangeError, billingToken, billingError, loginHint }) {
  const fetchFn = (u, o) => {
    if (job.cancelled) return Promise.reject(new Error('REPORT_CANCELLED'));
    return net.fetch(u, o);
  };
  const tid = graphToken.tid || exoToken?.tid;
  const initial = tenantDomains(tenant).find((d) => /onmicrosoft\.com$/i.test(d)) || '';
  const graph = graphClient(graphToken.accessToken, fetchFn);
  const exchange = exoToken
    ? exchangeClient(exoToken.accessToken, tid, `UPN:${exoToken.upn || loginHint}`, fetchFn, {
        fallbackAnchor: initial ? `UPN:SystemMailbox{bb558c35-97f1-4cb9-8ff7-d53741dc928c}@${initial}` : null,
      })
    : null;
  // Signed in to the right organisation? A saved tenant ID can be checked straight away.
  const early = checkTenant({ savedTenantId: tenant.tenantId, tokenTid: tid });
  if (!early.ok) throw Object.assign(new Error('REPORT_WRONG_TENANT'), { detail: early.why });
  reportProgress(job, { state: 'running' });
  // Microsoft's answers are kept with the report, so it can be built again with newer logic.
  const billing = billingToken ? billingClient(billingToken.accessToken, fetchFn) : null;
  const rec = recorder({ graph, exchange, dns: makeDns(), billing, rdap: makeRdap(fetchFn) });
  const data = await collect(rec.clients, { exchangeError, billingError, tenantId: tid, onProgress: (p) => reportProgress(job, p) });
  rec.tape.billingError = billingError || null;
  rec.tape.exchange = !!exchange;
  rec.tape.exchangeError = exchangeError || null;
  rec.tape.tenantId = tid || '';
  if (job.cancelled) throw new Error('REPORT_CANCELLED');
  // Without a saved tenant ID, its domains must match. Then the tenant ID is saved, so next
  // time it's checked (and signed in to) directly.
  const check = checkTenant({
    savedTenantId: tenant.tenantId,
    savedDomains: tenantDomains(tenant),
    tokenTid: tid,
    orgId: data.org && data.org.id,
    orgName: data.org && data.org.name,
    orgDomains: (data.domains || []).map((d) => d.name),
  });
  if (!check.ok) throw Object.assign(new Error('REPORT_WRONG_TENANT'), { detail: check.why });
  if (!tenant.tenantId && check.tenantId && tenantDomains(tenant).length) {
    try {
      vault.update(tenant.id, { tenantId: check.tenantId });
    } catch {
      /* not saved this time */
    }
  }
  const adminUpn = graphToken.upn || loginHint;
  // Compare with this tenant's previous report, if there is one.
  const snapshot = snapshotOf(data);
  let changes = null;
  try {
    const prev = reports.latestSnapshot(tenant.id);
    const ps = (prev && prev.meta && prev.meta.summary) || {};
    changes = prev ? reportDiff(prev.snap, snapshot, { checks: ps.baseline, score: ps.score ? ps.score.pct : null }) : null;
  } catch {
    /* no comparison this time */
  }
  const html = reportPage.render(data, { tenantName: tenant.name, adminUpn, appVersion: app.getVersion(), changes });
  const meta = reports.save({
    tenantId: tenant.id,
    tenantName: tenant.name,
    html,
    summary: reportPage.withChanges(reportPage.summary(data), changes),
    createdAt: data.generatedAt,
    adminUpn,
    snapshot,
    data: rec.tape,
    builtWith: app.getVersion(),
  });
  if (settings.reportKeep) reports.prune(settings.reportKeep, tenant.id);
  return meta;
}

// ---- building saved reports again with this version's logic, from what Microsoft answered then

// Builds one saved report again. Returns the new details, or null when it has no saved answers.
async function rebuildReport(meta) {
  const tape = reports.data(meta.id);
  if (!tape) return null;
  const data = await collect(replay(tape), { exchangeError: tape.exchangeError || null, billingError: tape.billingError || 'Added to TenantHop after this report was made.', tenantId: tape.tenantId || '', now: meta.createdAt });
  const snapshot = snapshotOf(data);
  let changes = null;
  try {
    const prev = reports.snapshotBefore(meta.tenantId, meta.createdAt);
    const ps = (prev && prev.meta && prev.meta.summary) || {};
    changes = prev ? reportDiff(prev.snap, snapshot, { checks: ps.baseline, score: ps.score ? ps.score.pct : null }) : null;
  } catch {
    /* no comparison this time */
  }
  const tenantName = (vault.list().find((t) => t.id === meta.tenantId) || {}).name || meta.tenantName;
  const html = reportPage.render(data, { tenantName, adminUpn: meta.adminUpn, appVersion: `${app.getVersion()} (rebuilt from the report of ${new Date(meta.createdAt).toLocaleDateString('en-GB')})`, changes });
  return reports.save({
    id: meta.id,
    tenantId: meta.tenantId,
    tenantName,
    html,
    summary: reportPage.withChanges(reportPage.summary(data), changes),
    createdAt: meta.createdAt,
    adminUpn: meta.adminUpn,
    snapshot,
    builtWith: app.getVersion(),
    rebuilt: Date.now(),
  });
}

// After an update, saved reports made by an older version are built again in the background,
// oldest first (so each compares with an already-rebuilt one before it). Once per version.
let rebuilding = false;
const REBUILD_DELAY_MS = 20 * 1000;

// Adds a full export to what's here, never overwriting anything (see Vault.mergeFull and
// fullexport.mergeSettings). The whole file is checked first, so a wrong password or a damaged
// file changes nothing. A backup of the vault is made before anything is added.
// The window's own small choices (last Overview tab, start page, list view), kept in its storage.
function cleanPrefs(p) {
  const out = {};
  for (const [k, v] of Object.entries(p && typeof p === 'object' ? p : {})) {
    if (/^tenanthop\.[\w.-]{1,60}$/.test(k) && typeof v === 'string' && v.length <= 20000) out[k] = v;
  }
  return out;
}

async function importFull(file, password) {
  if (!password) throw new Error('PASSWORD_REQUIRED');
  await fullExport.readFull(file, password, () => {});
  try {
    fullBackup('before import');
  } catch {
    /* the import still only adds */
  }
  let merged = { idMap: {}, added: 0, matched: 0, activity: 0 };
  let settingsChanged = [];
  let prefs = {};
  let added = 0;
  let skipped = 0;
  await fullExport.readFull(file, password, (part) => {
    if (part.t === 'vault') merged = vault.mergeFull(part.data);
    else if (part.t === 'settings') {
      settingsChanged = fullExport.mergeSettings(settings, part.data, {
        defaults: DEFAULT_SETTINGS,
        folderExists: (d) => {
          try {
            return fs.statSync(d).isDirectory();
          } catch {
            return false;
          }
        },
      });
      if (settingsChanged.length) saveSettings();
      if (settingsChanged.includes('theme')) nativeTheme.themeSource = settings.theme;
    } else if (part.t === 'prefs') {
      prefs = cleanPrefs(part.data);
    } else if (part.t === 'report') {
      const meta = { ...part.meta, tenantId: merged.idMap[part.meta.tenantId] || part.meta.tenantId };
      try {
        if (reports.saveRaw({ meta, report: part.report, snap: part.snap, data: part.data })) added++;
        else skipped++;
      } catch {
        skipped++;
      }
    }
  });
  send('reports:changed', {});
  return { full: true, added: merged.added, matched: merged.matched, activity: merged.activity, reports: added, reportsSkipped: skipped, settings: settingsChanged.length, prefs };
}

async function rebuildOldReports() {
  if (rebuilding || !vault.isUnlocked) return;
  rebuilding = true;
  let done = 0;
  try {
    // Wait until start-up is over, so it doesn't slow down opening the app.
    await new Promise((r) => setTimeout(r, REBUILD_DELAY_MS));
    const old = reports
      .list()
      .filter((m) => !m.unreadable && m.hasData && m.builtWith !== app.getVersion())
      .sort((a, b) => b.createdAt - a.createdAt);
    // Each tenant's newest report first (that's the one the Overview and tenant page use), then the rest.
    const seen = new Set();
    const newest = old.filter((m) => !seen.has(m.tenantId) && seen.add(m.tenantId));
    const rest = old.filter((m) => !newest.includes(m));
    for (const m of [...newest, ...rest]) {
      if (!vault.isUnlocked) break;
      // Reports being run come first.
      while (reportJobs.size && vault.isUnlocked) await new Promise((r) => setTimeout(r, 5000));
      try {
        if (await rebuildReport(m)) done++;
      } catch {
        /* left as it was */
      }
      await new Promise((r) => setTimeout(r, 50)); // keep the app responsive
    }
  } finally {
    rebuilding = false;
  }
  if (done) {
    send('reports:changed', {});
    send('ui:toast', { kind: 'info', text: `${done} saved report${done === 1 ? ' was' : 's were'} brought up to date with this version.` });
  }
}

// What changed between any two saved reports of the same tenant (older first).
function compareReports(olderId, newerId) {
  const list = reports.list();
  const a = list.find((m) => m.id === olderId);
  const b = list.find((m) => m.id === newerId);
  if (!a || !b || a.tenantId !== b.tenantId) throw new Error('BAD_INPUT');
  const [older, newer] = a.createdAt <= b.createdAt ? [a, b] : [b, a];
  const sa = reports.snapshot(older.id);
  const sb = reports.snapshot(newer.id);
  if (!sa || !sb) throw Object.assign(new Error('REPORT_TOO_OLD'), { detail: 'One of these reports was made before TenantHop kept what it needs to compare.' });
  const ps = older.summary || {};
  const r = reportDiff(sa, sb, { checks: ps.baseline, score: ps.score ? ps.score.pct : null });
  return { since: older.createdAt, until: newer.createdAt, groups: (r && r.groups) || [], count: (r && r.count) || 0 };
}

function cancelReports(tenantId) {
  for (const job of [...reportJobs.values()]) {
    if (tenantId && job.tenantId !== tenantId) continue;
    job.cancelled = true;
    if (job.abort) job.abort();
    // Still waiting in the queue: take it out straight away.
    const i = reportQueue.indexOf(job);
    if (i >= 0) {
      reportQueue.splice(i, 1);
      reportJobs.delete(job.tenantId);
      reportProgress(job, { state: 'cancelled', error: 'REPORT_CANCELLED' });
      if (job.weekly) weeklyJobEnded();
    }
  }
}

// Reports open in their own window, from memory, with no network access at all.
let reportSession = null;
function getReportSession() {
  if (reportSession) return reportSession;
  reportSession = session.fromPartition('tenanthop-report-viewer');
  reportSession.protocol.handle('tenanthop-report', (req) => {
    try {
      const id = new URL(req.url).hostname;
      const html = reports.read(id);
      return new Response(html, {
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:",
        },
      });
    } catch {
      return new Response('<p style="font-family:sans-serif">This report could not be opened.</p>', { status: 404, headers: { 'content-type': 'text/html' } });
    }
  });
  reportSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (_d, cb) => cb({ cancel: true }));
  reportSession.setPermissionRequestHandler((_wc, _p, cb) => cb(false));
  return reportSession;
}

function reportFileName(meta) {
  const d = new Date(meta.createdAt);
  const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return `${String(meta.tenantName || 'Tenant').replace(/[\\/:*?"<>|]+/g, ' ').trim()} M365 report ${stamp}.html`;
}

async function saveReportCopy(id, parent = win) {
  const meta = reports.list().find((m) => m.id === id);
  if (!meta || meta.unreadable) throw new Error('REPORT_MISSING');
  const html = reports.read(id);
  const r = await dialog.showSaveDialog(parent, {
    title: 'Save a copy of the report',
    defaultPath: path.join(app.getPath('documents'), reportFileName(meta)),
    filters: [{ name: 'Web page', extensions: ['html'] }],
  });
  if (r.canceled || !r.filePath) return null;
  fs.writeFileSync(r.filePath, html);
  return r.filePath;
}

// Lists that are folded away in the report are opened before printing.
const OPEN_DETAILS = "document.querySelectorAll('details').forEach(function (d) { d.open = true; })";

function printReport(wc) {
  wc.executeJavaScript(OPEN_DETAILS).catch(() => {});
  wc.print({});
}

// Saves a report as a PDF: drawn in a hidden window with the print layout (every tab, light colours).
async function saveReportPdf(id, parent = win) {
  const meta = reports.list().find((m) => m.id === id);
  if (!meta || meta.unreadable) throw new Error('REPORT_MISSING');
  const r = await dialog.showSaveDialog(parent, {
    title: 'Save the report as a PDF',
    defaultPath: path.join(app.getPath('documents'), reportFileName(meta).replace(/\.html$/, '.pdf')),
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  });
  if (r.canceled || !r.filePath) return null;
  const w = new BrowserWindow({ show: false, width: 1200, height: 900, webPreferences: { session: getReportSession(), sandbox: true, contextIsolation: true, nodeIntegration: false } });
  try {
    await w.loadURL(`tenanthop-report://${id}/`);
    await w.webContents.executeJavaScript(OPEN_DETAILS);
    const pdf = await w.webContents.printToPDF({ printBackground: true, landscape: true, pageSize: 'A4', margins: { marginType: 'default' } });
    fs.writeFileSync(r.filePath, pdf);
    return r.filePath;
  } finally {
    if (!w.isDestroyed()) w.destroy();
  }
}

// A short summary for the client, as a PDF (A4, portrait), from the summary kept with the report.
async function saveClientPdf(id, parent = win) {
  const meta = reports.list().find((m) => m.id === id);
  if (!meta || meta.unreadable) throw new Error('REPORT_MISSING');
  if (!meta.summary || !Array.isArray(meta.summary.baseline)) throw new Error('REPORT_TOO_OLD');
  const r = await dialog.showSaveDialog(parent, {
    title: 'Save a summary for the client',
    defaultPath: path.join(app.getPath('documents'), reportFileName(meta).replace(/\.html$/, ' - summary.pdf')),
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  });
  if (r.canceled || !r.filePath) return null;
  await htmlToPdf(renderClient(meta, clientOptions(meta)), r.filePath);
  return r.filePath;
}

// Your company's name and logo, for the client summary.
function clientOptions(meta) {
  const b = settings.brand || {};
  let accepted = {};
  try {
    accepted = (vault.list().find((t) => t.id === meta.tenantId) || {}).accepted || {};
  } catch {
    /* locked */
  }
  return { by: b.name || '', logo: b.logo || '', accepted, leaveOut: cleanLeaveOut(settings.licenceLeaveOut), prices: monthlyPrices(), currency: CURRENCIES.includes(settings.currency) ? settings.currency : '£' };
}

// The month a summary covers: the one most of the time between the two reports falls in.
function monthKey(at) {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
function monthLabel(since, until) {
  const mid = new Date(since ? (since + until) / 2 : until);
  return mid.toLocaleString('en-GB', { month: 'long', year: 'numeric' });
}

// Monthly summaries for clients: one PDF per tenant into a folder, each covering what changed
// since the report about a month before, with costs, things coming up and decisions to make.
async function saveMonthlyPdfs(ids) {
  const r = await dialog.showOpenDialog(win, { title: 'Choose a folder for the monthly summaries', defaultPath: app.getPath('documents'), properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  const folder = r.filePaths[0];
  const all = reports.list().filter((m) => !m.unreadable);
  const tenants = vault.list().filter((t) => !ids || ids.includes(t.id));
  const made = [];
  const skipped = [];
  for (const t of tenants) {
    const mine = all.filter((m) => m.tenantId === t.id).sort((a, b) => b.createdAt - a.createdAt);
    const newest = mine[0];
    if (!newest || !newest.summary || !Array.isArray(newest.summary.baseline)) {
      if (!ids || ids.includes(t.id)) skipped.push(t.name);
      continue;
    }
    // The report about a month before (at least 25 days older), or the oldest there is.
    const older = mine.find((m) => m.createdAt <= newest.createdAt - 25 * 864e5) || (mine.length > 1 ? mine[mine.length - 1] : null);
    let month = { label: monthLabel(null, newest.createdAt), since: null, groups: [], count: null };
    if (older) {
      try {
        const cmp = compareReports(older.id, newest.id);
        month = { label: monthLabel(cmp.since, cmp.until), since: cmp.since, groups: cmp.groups.map((g) => ({ title: g.title, n: g.items.length, items: g.items.slice(0, 8) })), count: cmp.count };
      } catch {
        month = { label: monthLabel(older.createdAt, newest.createdAt), since: newest.summary.changesSince || null, groups: newest.summary.changeGroups || [], count: newest.summary.changes };
      }
    }
    const file = path.join(folder, `${String(t.name).replace(/[\\/:*?"<>|]+/g, '-').slice(0, 80)} - monthly summary ${monthKey(month.since ? (month.since + newest.createdAt) / 2 : newest.createdAt)}.pdf`);
    await htmlToPdf(renderClient(newest, { ...clientOptions(newest), month }), file);
    made.push(t.name);
  }
  settings.monthlyMade = monthKey(Date.now());
  saveSettings();
  if (made.length) shell.openPath(folder);
  return { folder, made: made.length, skipped };
}

// Prints a page of our own HTML (no scripts, no network) to a PDF file.
async function htmlToPdf(html, file, { landscape = false } = {}) {
  const w = new BrowserWindow({ show: false, width: landscape ? 1300 : 900, height: landscape ? 900 : 1200, webPreferences: { session: getReportSession(), sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false } });
  try {
    await w.loadURL(`data:text/html;charset=utf-8;base64,${Buffer.from(html, 'utf8').toString('base64')}`);
    const pdf = await w.webContents.printToPDF({ printBackground: true, landscape, pageSize: 'A4', margins: { marginType: 'none' }, preferCSSPageSize: true });
    fs.writeFileSync(file, pdf);
    return file;
  } finally {
    if (!w.isDestroyed()) w.destroy();
  }
}

// Each saved tenant with its newest report, the newest one from at least 3 weeks before it
// (for progress), and the checks accepted for it.
function overviewTenants() {
  const all = reports.list().filter((m) => !m.unreadable);
  return vault.list().map((t) => {
    const mine = all.filter((m) => m.tenantId === t.id);
    const meta = mine[0] || null;
    const prev = meta ? mine.find((m) => m.createdAt <= meta.createdAt - 21 * 864e5 && m.summary && Array.isArray(m.summary.baseline)) || null : null;
    return { name: t.name, meta, prev, accepted: t.accepted || {} };
  });
}

function overviewHtml() {
  return renderOverviewReport(overviewTenants(), {
    jobTitle: (id) => (powershell.taskById(id) || {}).title || '',
    prices: monthlyPrices(),
    currency: settings.currency || '£',
    by: (settings.brand && settings.brand.name) || '',
    leaveOut: cleanLeaveOut(settings.licenceLeaveOut),
  });
}

// The Overview page as a PDF (A4 landscape), for inside the business.
async function saveOverviewPdf(parent = win) {
  const d = new Date();
  const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const r = await dialog.showSaveDialog(parent, {
    title: 'Save the overview as a PDF',
    defaultPath: path.join(app.getPath('documents'), `Client security overview ${stamp}.pdf`),
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  });
  if (r.canceled || !r.filePath) return null;
  return htmlToPdf(overviewHtml(), r.filePath, { landscape: true });
}

function openReportWindow(id, part) {
  const hash = /^[a-z]+$/.test(part || '') ? `#${part}` : '';
  for (const w of reportWindows) {
    if (w.reportId === id && !w.isDestroyed()) {
      if (w.isMinimized()) w.restore();
      if (hash) w.loadURL(`tenanthop-report://${id}/${hash}`).catch(() => {});
      w.focus();
      return;
    }
  }
  const meta = reports.list().find((m) => m.id === id);
  if (!meta || meta.unreadable) throw new Error('REPORT_MISSING');
  const bounds = win.getBounds();
  const w = new BrowserWindow({
    width: Math.min(1400, bounds.width),
    height: Math.min(900, bounds.height),
    minWidth: 640,
    minHeight: 400,
    title: `${meta.tenantName} – report`,
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0e1012' : '#eceeef',
    autoHideMenuBar: true,
    webPreferences: { session: getReportSession(), sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false },
  });
  w.reportId = id;
  w.setMenu(null);
  w.webContents.on('did-finish-load', () => !w.isDestroyed() && w.webContents.setZoomFactor(textZoom()));
  reportWindows.add(w);
  w.on('closed', () => reportWindows.delete(w));
  const wc = w.webContents;
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', (e, legacy) => {
    const url = e && typeof e.url === 'string' ? e.url : legacy;
    // "Fix with PowerShell…" in the report: open the job, filled in, in the main window.
    if (String(url).startsWith(`tenanthop-report://${id}/fix?`)) {
      e.preventDefault();
      try {
        const q = new URL(url).searchParams;
        const task = q.get('task') || '';
        const values = JSON.parse(q.get('v') || '{}');
        if (!powershell.taskById(task) || !values || typeof values !== 'object' || Array.isArray(values)) return;
        const clean = {};
        for (const [k, v] of Object.entries(values).slice(0, 20)) if (/^[a-z]{1,30}$/i.test(k) && typeof v === 'string' && v.length <= 300) clean[k] = v;
        if (win.isMinimized()) win.restore();
        win.show();
        win.focus();
        send('ui:tenant-action', { id: meta.tenantId, action: 'fix', preset: { task, values: clean } });
      } catch {
        /* a broken link: ignore */
      }
      return;
    }
    if (!String(url).startsWith(`tenanthop-report://${id}`)) e.preventDefault();
  });
  // Fix buttons only work inside TenantHop, so they're hidden in saved copies of the report.
  wc.on('dom-ready', () => wc.insertCSS('.fixlink{display:inline-block !important}').catch(() => {}));
  const save = () => saveReportCopy(id, w).catch(() => {});
  const savePdf = () => saveReportPdf(id, w).catch(() => {});
  wc.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown' || !(input.control || input.meta)) return;
    const key = input.key.toLowerCase();
    if (key === 's' && input.shift) {
      e.preventDefault();
      savePdf();
    } else if (key === 's') {
      e.preventDefault();
      save();
    } else if (key === 'p') {
      e.preventDefault();
      printReport(wc);
    } else if (key === 'w') {
      e.preventDefault();
      w.close();
    }
  });
  wc.on('context-menu', (_e, p) => {
    const items = [];
    if (p.selectionText) items.push({ role: 'copy' }, { type: 'separator' });
    items.push(
      { label: 'Save a copy…', accelerator: 'CmdOrCtrl+S', click: save },
      { label: 'Save as PDF…', accelerator: 'CmdOrCtrl+Shift+S', click: savePdf },
      { label: 'Print…', accelerator: 'CmdOrCtrl+P', click: () => printReport(wc) }
    );
    Menu.buildFromTemplate(items).popup({ window: w });
  });
  w.loadURL(`tenanthop-report://${id}/${hash}`).catch(() => {});
}

function closeReportWindows() {
  for (const w of reportWindows) if (!w.isDestroyed()) w.close();
}

// ---------------------------------------------------------------- mail checks

const MAILCHECK_MAX = 30;

// A tenant's mail domains: the ones saved with it (main first), then any more found in its
// newest report. The report also gives the exact DKIM values Exchange expects.
function tenantMailDomains(tenantId) {
  const t = vault.get(tenantId);
  let latest = null;
  try {
    latest = reports.latestSnapshot(tenantId);
  } catch {
    /* no reports */
  }
  const snap = latest && latest.snap;
  const list = [];
  const add = (d, from) => {
    const clean = mailcheck.cleanDomain(d);
    if (clean && !/\.onmicrosoft\.com$/.test(clean) && !list.some((x) => x.name === clean)) list.push({ name: clean, from });
  };
  for (const d of tenantDomains(t)) add(d, 'saved');
  if (!list.length) add(t.email, 'saved'); // no domain saved: the admin email's domain
  for (const d of (snap && snap.mailDomains) || []) add(d, 'report');
  const dkim = new Map(((snap && snap.dkim) || []).map((k) => [String(k.domain).toLowerCase(), k]));
  return { domains: list, dkim, reportAt: latest ? latest.meta.createdAt : null, name: t.name };
}

async function runMailCheck({ text, tenantId, domain } = {}) {
  let domains;
  let dkim = new Map();
  let source = { from: 'typed' };
  if (tenantId) {
    const r = tenantMailDomains(tenantId);
    domains = r.domains.map((d) => d.name);
    if (domain) domains = domains.filter((d) => d === String(domain).toLowerCase());
    dkim = r.dkim;
    source = { from: 'tenant', reportAt: r.reportAt, tenantId, name: r.name, single: !!domain };
  } else {
    domains = mailcheck.parseDomains(text);
  }
  if (!domains.length) throw new Error(tenantId ? 'MAILCHECK_NO_TENANT_DOMAINS' : 'MAILCHECK_NO_DOMAINS');
  if (domains.length > MAILCHECK_MAX) throw new Error('MAILCHECK_TOO_MANY');
  const dns = makeDns();
  const results = [];
  for (const d of domains) {
    const k = dkim.get(d.toLowerCase());
    results.push(await mailcheck.checkDomain(d, dns, { dkim: k ? { enabled: k.enabled, selector1: k.selector1, selector2: k.selector2 } : null }));
  }
  return { results, source, checkedAt: Date.now(), fixesText: mailcheck.fixesText(results) };
}

// ---------------------------------------------------------------- IPC

function handle(channel, fn) {
  ipcMain.handle(channel, async (event, arg) => {
    if (!win || event.sender !== win.webContents) return { ok: false, error: 'FORBIDDEN' };
    try {
      return { ok: true, data: await fn(arg) };
    } catch (e) {
      // detail: a sentence for you (which field is missing, which tenant it reached...).
      return { ok: false, error: e && e.message ? e.message : String(e), ...(e && e.detail ? { detail: String(e.detail).slice(0, 800) } : {}) };
    }
  });
}

function appState() {
  const exists = vault.exists();
  return {
    checkWhy: WHY,
    stage: !exists ? 'setup' : vault.isUnlocked ? 'ready' : 'locked',
    needsPassword: exists ? vault.needsPassword() : false,
    osProtection: osProtection.available(),
    platform: process.platform,
    version: app.getVersion(),
    theme: settings.theme,
    autoLockMinutes: settings.autoLockMinutes,
    idleCloseHours: settings.idleCloseHours,
    checkUpdates: settings.checkUpdates,
    reportKeep: settings.reportKeep || 0,
    weekly: weeklySetting(settings.weekly),
    licencePrices: cleanPrices(settings.licencePrices),
    currency: CURRENCIES.includes(settings.currency) ? settings.currency : '£',
    licenceLeaveOut: cleanLeaveOut(settings.licenceLeaveOut),
    licencePeriods: cleanPeriods(settings.licencePeriods),
    notifications: settings.notifications !== false,
    pageCache: sharedPageFilesOn(),
    pageCacheAvailable: SHARED_PAGE_FILES_AVAILABLE,
    monthlyMade: settings.monthlyMade || '',
    todo: cleanTodo(settings.todo),
    textSize: textZoom(),
    brand: { name: (settings.brand && settings.brand.name) || '', logo: (settings.brand && settings.brand.logo) || '' },
    passwordDays: PASSWORD_DAYS_CHOICES.includes(Number(settings.passwordDays)) ? Number(settings.passwordDays) : 90,
    update: latestUpdate,
    lastUpdateCheck,
    whatsNew: pendingWhatsNew,
    backupDir: backupDir(),
    dataDir,
  };
}

// Weekly reports: day 0-6 (Sunday-Saturday) or -1 for off; mode 'remind' or 'auto';
// folder: where the PDFs are saved after a weekly run ('' for nowhere).
function weeklySetting(w) {
  const day = Number(w && w.day);
  return {
    day: Number.isInteger(day) && day >= 0 && day <= 6 ? day : -1,
    mode: w && w.mode === 'auto' ? 'auto' : 'remind',
    folder: w && typeof w.folder === 'string' && path.isAbsolute(w.folder) ? w.folder : '',
  };
}

// Monthly price of each licence, by name, for the money wasted on unused licences.
function cleanPrices(p) {
  const out = {};
  if (!p || typeof p !== 'object') return out;
  for (const [k, v] of Object.entries(p).slice(0, 300)) {
    const n = Math.round(Number(v) * 100) / 100;
    if (k && k.length <= 120 && Number.isFinite(n) && n > 0 && n < 100000) out[k] = n;
  }
  return out;
}

const CURRENCIES = ['£', '€', '$'];

// Prices for yearly subscriptions are kept as typed, with the period; this gives each a month.
function cleanPeriods(m) {
  const out = {};
  if (!m || typeof m !== 'object') return out;
  for (const [k, v] of Object.entries(m).slice(0, 300)) if (k && k.length <= 120 && v === 'year') out[k] = 'year';
  return out;
}
function monthlyPrices() {
  const prices = cleanPrices(settings.licencePrices);
  const per = cleanPeriods(settings.licencePeriods);
  const out = {};
  for (const [k, v] of Object.entries(prices)) out[k] = per[k] === 'year' ? Math.round((v / 12) * 100) / 100 : v;
  return out;
}

// Licences left out of "unused licences" by hand (true), or counted although they look
// like a nonprofit grant (false), by name.
function cleanLeaveOut(m) {
  const out = {};
  if (!m || typeof m !== 'object') return out;
  for (const [k, v] of Object.entries(m).slice(0, 300)) if (k && k.length <= 120 && typeof v === 'boolean') out[k] = v;
  return out;
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

function registerIpc() {
  handle('app:state', () => appState());

  handle('vault:create', ({ password } = {}) => {
    vault.create({ password: password || null });
    runBackupIfDue('first');
    return appState();
  });

  handle('vault:unlock', ({ password } = {}) => {
    vault.unlock(password);
    flushActivity();
    viewsHidden = false;
    layoutViews();
    runBackupIfDue();
    return appState();
  });

  handle('vault:lock', () => {
    lockApp();
    return appState();
  });

  handle('security:setPassword', ({ newPassword, currentPassword }) => {
    if (newPassword && String(newPassword).length < 8) throw new Error('APP_PASSWORD_SHORT');
    vault.setAppPassword(newPassword || null, currentPassword);
    return appState();
  });

  handle('tenants:list', () => ({ active: vault.list(), deleted: vault.listDeleted() }));
  handle('tenants:get', (id) => vault.get(id));
  handle('tenants:add', (data) => vault.add(data));
  handle('tenants:update', ({ id, data }) => {
    const t = vault.update(id, data);
    const full = vault.get(id);
    for (const tab of tabs.values()) {
      if (tab.tenantId !== id) continue;
      tab.name = t.name;
      const a = full.accounts.find((x) => x.id === tab.accountId);
      tab.accountLabel = accountLabelOf(full, a);
    }
    pushTabs();
    return t;
  });
  handle('tenants:remove', (id) => vault.remove(id));
  handle('tenants:restore', (id) => vault.restore(id));
  handle('tenants:purge', (id) => vault.purge(id));
  handle('tenants:emptyBin', () => vault.emptyBin());

  handle('clip:copy', ({ id, field, accountId }) => {
    if (!['email', 'password', 'domain'].includes(field)) throw new Error('FORBIDDEN');
    const value = field === 'domain' ? vault.get(id).domain : (vault.account(id, accountId) || {})[field];
    if (!value) throw new Error('NOTHING_TO_COPY');
    copyTemporarily(value);
    return { clearsInSeconds: CLIPBOARD_CLEAR_MS / 1000 };
  });

  handle('tabs:open', (arg) => (arg && typeof arg === 'object' ? openTenant(arg.tenantId, { accountId: arg.accountId || undefined }) : openTenant(arg)));
  handle('tabs:openUser', (arg) => openUser(arg || {}));
  handle('ps:menu', () => ({ ...powershell.menu(), available: !!findPowerShell(), platform: process.platform }));
  handle('ps:open', (arg) => openPowerShell(arg || {}));
  handle('ps:results', () => importPsLogs());
  handle('ps:copyScript', (arg) => {
    clipboard.writeText(psScript(arg || {}).script);
    return true;
  });
  handle('tenants:setPassword', async ({ tenantId, accountId, password, tabId } = {}) => {
    const t = vault.setAccountPassword(tenantId, accountId, password);
    const tab = tabId && tabs.get(tabId);
    if (tab && tab.tenantId === tenantId && tab.accountId === accountId) await signInAgain(tabId);
    return t;
  });
  handle('settings:passwordDays', (days) => {
    settings.passwordDays = PASSWORD_DAYS_CHOICES.includes(Number(days)) ? Number(days) : 90;
    saveSettings();
    return settings.passwordDays;
  });
  handle('settings:weekly', (w) => {
    settings.weekly = weeklySetting({ ...weeklySetting(settings.weekly), ...(w || {}), folder: weeklySetting(settings.weekly).folder });
    saveSettings();
    return settings.weekly;
  });
  handle('settings:weeklyFolder', async (clear) => {
    let folder = '';
    if (!clear) {
      const r = await dialog.showOpenDialog(win, { title: 'Where should weekly PDFs be saved?', properties: ['openDirectory', 'createDirectory'], defaultPath: app.getPath('documents') });
      if (r.canceled || !r.filePaths[0]) return weeklySetting(settings.weekly);
      folder = r.filePaths[0];
    }
    settings.weekly = { ...weeklySetting(settings.weekly), folder };
    saveSettings();
    return settings.weekly;
  });
  handle('settings:licencePrice', ({ name, price, per } = {}) => {
    if (typeof name === 'string' && name && name.length <= 120 && (per === 'year' || per === 'month')) {
      const periods = cleanPeriods(settings.licencePeriods);
      if (per === 'year') periods[name] = 'year';
      else delete periods[name];
      settings.licencePeriods = periods;
    }
    const p = { ...cleanPrices(settings.licencePrices) };
    const n = Number(price);
    if (typeof name !== 'string' || !name) throw new Error('BAD_INPUT');
    if (!price && price !== 0) delete p[name];
    else if (Number.isFinite(n) && n >= 0) {
      if (n === 0) delete p[name];
      else p[name] = n;
    } else throw new Error('BAD_INPUT');
    settings.licencePrices = cleanPrices(p);
    saveSettings();
    return { prices: settings.licencePrices, periods: cleanPeriods(settings.licencePeriods) };
  });
  handle('settings:licenceLeaveOut', ({ name, leaveOut } = {}) => {
    if (typeof name !== 'string' || !name || name.length > 120) throw new Error('BAD_INPUT');
    const m = cleanLeaveOut(settings.licenceLeaveOut);
    if (typeof leaveOut === 'boolean') m[name] = leaveOut;
    else delete m[name];
    settings.licenceLeaveOut = m;
    saveSettings();
    return m;
  });
  // To do: what you marked done, put off or ignored. Keys are tenant ID, kind and a hash of
  // the item, so no names or addresses are kept here.
  handle('todo:set', ({ key, mark } = {}) => {
    if (typeof key !== 'string' || !/^[\w-]{1,64}\|[a-z]{2,20}\|[0-9a-z]{1,16}$/.test(key)) throw new Error('BAD_INPUT');
    const todo = cleanTodo(settings.todo);
    const now = Date.now();
    if (mark === 'done') todo[key] = { m: 'done', at: now };
    else if (mark === 'later') todo[key] = { m: 'later', at: now, until: now + 7 * 864e5 };
    else if (mark === 'ignored') todo[key] = { m: 'ignored', at: now };
    else if (mark === null) delete todo[key];
    else throw new Error('BAD_INPUT');
    settings.todo = todo;
    saveSettings();
    return todo;
  });

  handle('settings:pageCache', (on) => {
    settings.pageCache = !!on;
    saveSettings();
    for (const t of tabs.values()) (settings.pageCache ? useSharedPageFiles : stopSharedPageFiles)(t);
    return settings.pageCache;
  });
  handle('pagecache:stats', () => (pageCache ? pageCache.stats() : { files: 0, bytes: 0, hits: 0, misses: 0 }));
  handle('pagecache:clear', () => {
    if (pageCache) pageCache.clear();
    return true;
  });
  handle('settings:notifications', (on) => {
    settings.notifications = !!on;
    saveSettings();
    return settings.notifications;
  });
  handle('settings:currency', (c) => {
    settings.currency = CURRENCIES.includes(c) ? c : '£';
    saveSettings();
    return settings.currency;
  });
  handle('settings:brandName', (name) => {
    settings.brand = { ...(settings.brand || {}), name: String(name || '').trim().slice(0, 80) };
    saveSettings();
    return settings.brand;
  });
  handle('settings:brandLogo', async (clear) => {
    let logo = '';
    if (!clear) {
      const r = await dialog.showOpenDialog(win, { title: 'Choose your logo', properties: ['openFile'], filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg'] }] });
      if (r.canceled || !r.filePaths[0]) return settings.brand || {};
      const file = r.filePaths[0];
      const buf = fs.readFileSync(file);
      if (buf.length > 300 * 1024) throw Object.assign(new Error('BAD_INPUT'), { detail: 'That image is over 300 KB. Use a smaller one (a few hundred pixels wide is plenty).' });
      const png = buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
      const jpg = buf[0] === 0xff && buf[1] === 0xd8;
      if (!png && !jpg) throw Object.assign(new Error('BAD_INPUT'), { detail: 'Use a PNG or JPEG image.' });
      logo = `data:image/${png ? 'png' : 'jpeg'};base64,${buf.toString('base64')}`;
    }
    settings.brand = { ...(settings.brand || {}), logo };
    saveSettings();
    return settings.brand;
  });
  handle('tenants:accept', ({ tenantId, checkId, note } = {}) => vault.setAccepted(tenantId, checkId, note == null ? null : String(note)));
  handle('reports:run', (tenantId) => startReport(tenantId));
  handle('mail:check', (arg) => runMailCheck(arg || {}));
  handle('mail:tenantDomains', (tenantId) => {
    const r = tenantMailDomains(tenantId);
    return { domains: r.domains, reportAt: r.reportAt, dkimKnown: r.dkim.size > 0 };
  });
  handle('clip:text', (text) => {
    clipboard.writeText(String(text || '').slice(0, 50000));
  });
  handle('reports:runMany', (arg) => (Array.isArray(arg) ? startReports(arg) : startReports(arg && arg.ids, { weekly: !!(arg && arg.weekly) })));
  handle('reports:pdf', (id) => saveReportPdf(id));
  handle('reports:clientPdf', (id) => saveClientPdf(id));
  handle('reports:monthlyPdfs', (ids) => saveMonthlyPdfs(Array.isArray(ids) ? ids.map(String) : null));
  handle('reports:compare', ({ older, newer } = {}) => compareReports(older, newer));
  handle('reports:rebuildOld', () => {
    rebuildOldReports();
    return true;
  });
  handle('reports:overviewPdf', () => saveOverviewPdf());
  handle('reports:overviewCsv', async (kind) => {
    const NAMES = { security: 'security checks', licences: 'licences', renewals: 'renewals', changes: 'changes', mailboxes: 'mailboxes nearly full', billing: 'billing', comingup: 'coming up' };
    if (!NAMES[kind]) throw new Error('BAD_INPUT');
    const r = await dialog.showSaveDialog(win, {
      title: `Export ${NAMES[kind]}`,
      defaultPath: path.join(app.getPath('documents'), `TenantHop ${NAMES[kind]} ${today()}.csv`),
      filters: [{ name: 'CSV spreadsheet (opens in Excel)', extensions: ['csv'] }],
    });
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, overviewCsv(overviewTenants(), kind, { prices: monthlyPrices(), leaveOut: cleanLeaveOut(settings.licenceLeaveOut) }));
    return r.filePath;
  });
  handle('reports:search', (q) => reports.search(String(q || '').slice(0, 100)));
  handle('settings:reportKeep', (n) => {
    settings.reportKeep = REPORT_KEEP_CHOICES.includes(Number(n)) ? Number(n) : 0;
    saveSettings();
    const removed = settings.reportKeep ? reports.prune(settings.reportKeep) : 0;
    return { keep: settings.reportKeep, removed };
  });
  handle('reports:cancel', (tenantId) => cancelReports(tenantId));
  handle('reports:running', () => runningReports());
  handle('reports:list', () => reports.list());
  handle('reports:open', (arg) => (arg && typeof arg === 'object' ? openReportWindow(arg.id, arg.part) : openReportWindow(arg)));
  handle('reports:save', (id) => saveReportCopy(id));
  handle('reports:remove', (id) => {
    for (const w of reportWindows) if (w.reportId === id && !w.isDestroyed()) w.close();
    reports.remove(id);
  });
  handle('tabs:close', (id) => closeTab(id));
  handle('tabs:closeAll', () => closeAllTabs());
  handle('tabs:select', (id) => selectTab(id));
  handle('tabs:uncover', (id) => {
    const tab = tabs.get(id);
    if (tab) uncover(tab);
  });
  handle('tabs:signInAgain', (id) => signInAgain(id));
  handle('tabs:zoom', ({ id, action }) => {
    const tab = tabs.get(id);
    if (tab && ['in', 'out', 'reset'].includes(action)) zoomTab(tab, action);
  });
  handle('tabs:find', ({ id, text, forward = true, newSearch = true }) => {
    const tab = tabs.get(id);
    if (!tab || tab.view.webContents.isDestroyed()) return;
    const wc = tab.view.webContents;
    if (!text) {
      wc.stopFindInPage('clearSelection');
      send('tabs:found', { tabId: id, active: 0, matches: 0 });
      return;
    }
    wc.findInPage(String(text).slice(0, 200), { forward: !!forward, findNext: !!newSearch });
  });
  handle('tabs:stopFind', (id) => {
    const tab = tabs.get(id);
    if (tab && !tab.view.webContents.isDestroyed()) tab.view.webContents.stopFindInPage('clearSelection');
  });
  handle('tabs:portals', ({ id, x, y }) => showPortalsMenu(id, x, y));
  handle('tabs:openAt', ({ tenantId, key, accountId }) => openTenantAt(tenantId, key, accountId || undefined));
  handle('tenants:menu', ({ id, x, y, count }) => showTenantMenu(id, x, y, count));
  handle('portals:list', (tenantId) => {
    let domain = '';
    try {
      domain = tenantId ? portalDomain(vault.get(tenantId)) : '';
    } catch {
      /* unknown tenant: generic links */
    }
    return portalLinks(domain).map(({ key, short, label, words }) => ({ key, short, label, words }));
  });
  handle('tenants:lookup', (domain) => lookupTenant(domain, (url, opts) => net.fetch(url, opts)));
  handle('activity:list', ({ days = 90 } = {}) => vault.activityRecent({ days: Math.max(1, Math.min(365, Number(days) || 90)) }));
  handle('activity:clear', () => vault.clearActivity());
  handle('activity:export', async () => {
    const text = vault.exportActivityCSV();
    const r = await dialog.showSaveDialog(win, {
      title: 'Export activity',
      defaultPath: `TenantHop-activity-${today()}.csv`,
      filters: [{ name: 'CSV spreadsheet', extensions: ['csv'] }],
    });
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, '\uFEFF' + text);
    return r.filePath;
  });
  handle('win:fullscreen', () => {
    win.setFullScreen(!win.isFullScreen());
    return win.isFullScreen();
  });
  handle('tabs:nav', ({ id, action }) => {
    const tab = tabs.get(id);
    if (!tab || tab.view.webContents.isDestroyed()) return;
    const wc = tab.view.webContents;
    if (action === 'back' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
    if (action === 'forward' && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
    if (action === 'reload') wc.reload();
    if (action === 'home') {
      let start = DEFAULT_START_URL;
      try {
        start = vault.get(tab.tenantId).startUrl || DEFAULT_START_URL;
      } catch {
        /* tenant deleted meanwhile */
      }
      wc.loadURL(start).catch(() => {});
    }
  });
  handle('tabs:bounds', (r) => {
    // The window's page is drawn at the text size, so its measurements are scaled to the window.
    const z = textZoom();
    viewBounds = {
      x: Math.max(0, Math.round(r.x * z)),
      y: Math.max(0, Math.round(r.y * z)),
      width: Math.max(0, Math.round(r.width * z)),
      height: Math.max(0, Math.round(r.height * z)),
    };
    layoutViews();
  });
  handle('tabs:hide', (hidden) => {
    viewsHidden = !!hidden || (vault && !vault.isUnlocked);
    layoutViews();
    if (!viewsHidden) focusActiveTab();
  });

  handle('settings:textSize', (size) => {
    if (!TEXT_SIZES.includes(Number(size))) throw new Error('BAD_VALUE');
    settings.textSize = Number(size);
    saveSettings();
    win.webContents.setZoomFactor(textZoom());
    for (const w of reportWindows) if (!w.isDestroyed()) w.webContents.setZoomFactor(textZoom());
    try {
      win.setTitleBarOverlay(overlayColors());
    } catch {
      /* not on every system */
    }
    return settings.textSize;
  });
  handle('settings:theme', (theme) => {
    if (!['system', 'light', 'dark'].includes(theme)) throw new Error('BAD_VALUE');
    settings.theme = theme;
    nativeTheme.themeSource = theme;
    saveSettings();
    return theme;
  });
  handle('settings:idleClose', (hours) => {
    settings.idleCloseHours = [0, 1, 2, 4, 8].includes(Number(hours)) ? Number(hours) : 4;
    saveSettings();
    return settings.idleCloseHours;
  });
  handle('settings:checkUpdates', (on) => {
    settings.checkUpdates = !!on;
    saveSettings();
    if (settings.checkUpdates) checkForUpdates();
    return settings.checkUpdates;
  });
  handle('app:checkUpdates', () => checkForUpdates({ manual: true }));
  handle('app:installUpdate', () => installUpdate());
  handle('app:whatsNewSeen', () => {
    pendingWhatsNew = null;
  });
  handle('app:changelog', () => loadChangelog());
  handle('app:openRelease', (url) => {
    if (!updates.isReleaseUrl(url)) throw new Error('FORBIDDEN');
    return shell.openExternal(url);
  });
  handle('settings:autoLock', (mins) => {
    settings.autoLockMinutes = Math.max(0, Math.min(240, Number(mins) || 0));
    saveSettings();
    return settings.autoLockMinutes;
  });

  // ---- export / import
  handle('data:exportEncrypted', async (password) => {
    const text = vault.exportEncrypted(password);
    const r = await dialog.showSaveDialog(win, {
      title: 'Save encrypted export',
      defaultPath: `TenantHop-export-${today()}.tenanthop`,
      filters: [{ name: 'TenantHop export', extensions: ['tenanthop'] }],
    });
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, text, { mode: 0o600 });
    return r.filePath;
  });

  // Everything in one password-protected file: tenants, accepted checks, Activity, reports, settings.
  handle('data:exportFull', async ({ password, prefs, parts } = {}) => {
    const want = { tenants: true, accepted: true, activity: true, reports: true, settings: true, ...(parts || {}) };
    if (!password || String(password).length < 8) throw new Error('EXPORT_PASSWORD_SHORT');
    const r = await dialog.showSaveDialog(win, {
      title: 'Save full export',
      defaultPath: `TenantHop-full-export-${today()}.tenanthop`,
      filters: [{ name: 'TenantHop export', extensions: ['tenanthop'] }],
    });
    if (r.canceled || !r.filePath) return null;
    const list = want.reports ? reports.list().filter((m) => !m.unreadable) : [];
    // Only the parts ticked: tenants (with or without their accepted checks), Activity.
    const all = vault.fullData();
    const data = {
      ...all,
      tenants: want.tenants ? all.tenants.map((t) => (want.accepted ? t : { ...t, accepted: {} })) : want.accepted ? all.tenants.map((t) => ({ id: t.id, name: t.name, email: t.email, tenantId: t.tenantId, accepted: t.accepted || {}, onlyAccepted: true })) : [],
      activity: want.activity ? all.activity || [] : [],
    };
    function* reportParts() {
      for (const m of list) yield reports.rawParts(m.id);
    }
    const out = await fullExport.writeFull(r.filePath, { password, appVersion: app.getVersion(), vault: data, settings: want.settings ? settings : {}, prefs: want.settings ? cleanPrefs(prefs) : {}, reports: reportParts() });
    return { file: r.filePath, ...out };
  });

  handle('data:exportCSV', async () => {
    const text = vault.exportCSV();
    const r = await dialog.showSaveDialog(win, {
      title: 'Save as spreadsheet (NOT encrypted)',
      defaultPath: `TenantHop-export-${today()}.csv`,
      filters: [{ name: 'CSV spreadsheet', extensions: ['csv'] }],
    });
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, '﻿' + text, { mode: 0o600 });
    return r.filePath;
  });

  handle('data:pickImport', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Import tenants',
      properties: ['openFile'],
      filters: [
        { name: 'TenantHop export, CSV or Bitwarden export', extensions: ['tenanthop', 'csv', 'txt', 'json'] },
        { name: 'All files', extensions: ['*'] },
      ],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    const file = r.filePaths[0];
    lastImportPath = file;
    if (fullExport.isFullExport(file)) return { file: path.basename(file), format: 'full' };
    if (fs.statSync(file).size > 20 * 1024 * 1024) throw new Error('FILE_TOO_BIG');
    return { file: path.basename(file), format: Vault.detectFormat(fs.readFileSync(file, 'utf8')) };
  });

  handle('data:import', async ({ password } = {}) => {
    if (!lastImportPath) throw new Error('NO_FILE');
    if (fullExport.isFullExport(lastImportPath)) {
      const result = await importFull(lastImportPath, password);
      lastImportPath = null;
      return result;
    }
    const result = vault.import(fs.readFileSync(lastImportPath, 'utf8'), { password });
    lastImportPath = null;
    return result;
  });

  // ---- backups
  handle('backups:list', () => {
    backups.setDir(backupDir());
    return { dir: backups.dir, copyDir: settings.backupCopyDir || '', reports: backups.reportIds().length, items: backups.list().map(({ file, created, reason }) => ({ file, created, reason })) };
  });
  handle('backups:now', () => fullBackup('manual'));
  handle('backups:inspect', (file) => inspectBackup(String(file || '')));
  handle('backups:restoreParts', ({ file, parts } = {}) => restoreParts(String(file || ''), parts || {}));
  handle('backups:copyFolder', async (clear) => {
    if (clear) {
      settings.backupCopyDir = '';
      saveSettings();
      return '';
    }
    const r = await dialog.showOpenDialog(win, { title: 'Choose a second folder for backups (OneDrive, a network folder)', properties: ['openDirectory', 'createDirectory'], defaultPath: settings.backupCopyDir || app.getPath('documents') });
    if (r.canceled || !r.filePaths[0]) return null;
    if (!isWritable(r.filePaths[0])) throw new Error('FOLDER_NOT_WRITABLE');
    if (path.resolve(r.filePaths[0]) === path.resolve(backupDir())) throw Object.assign(new Error('BAD_INPUT'), { detail: "That's the backup folder itself. Choose somewhere else, ideally not on this computer's own drive." });
    settings.backupCopyDir = r.filePaths[0];
    saveSettings();
    fullBackup('manual');
    return settings.backupCopyDir;
  });
  handle('backups:openFolder', () => shell.openPath(backupDir()));
  handle('backups:changeFolder', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Choose backup folder',
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: backupDir(),
    });
    if (r.canceled || !r.filePaths[0]) return null;
    if (!isWritable(r.filePaths[0])) throw new Error('FOLDER_NOT_WRITABLE');
    settings.backupDir = r.filePaths[0];
    saveSettings();
    backups.setDir(backupDir());
    runBackupIfDue();
    return backups.dir;
  });
  handle('backups:restore', async (file) => {
    backups.setDir(backupDir());
    const snap = backups.read(file);
    const safety = vault.snapshot();
    fs.writeFileSync(path.join(dataDir, 'before-restore.json'), JSON.stringify(safety), { mode: 0o600 });
    cancelReports(); // the restored logins may use a different key
    closeReportWindows();
    await closeAllTabs();
    vault.writeSnapshot(snap);
    if (!vault.needsPassword()) {
      try {
        vault.unlock();
      } catch (e) {
        // Backup can't be opened on this computer: put things back as they were.
        vault.writeSnapshot(safety);
        if (!vault.needsPassword()) vault.unlock();
        throw new Error(e.message === 'OS_KEY_MISMATCH' ? 'BACKUP_OTHER_COMPUTER' : e.message);
      }
    }
    return appState();
  });
}

// ---------------------------------------------------------------- start

app.on('second-instance', () => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});

// Windows shows notifications under the app's ID (the same one the installer uses).
if (process.platform === 'win32') app.setAppUserModelId('com.obtusecoder.tenanthop');

app.whenReady().then(() => {
  removeOldPsScripts();
  Menu.setApplicationMenu(null);
  app.userAgentFallback = cleanUserAgent(app.userAgentFallback);
  vault = new Vault({ dir: dataDir, os: osProtection });
  backups = new Backups({ dir: backupDir() });
  reports = new ReportStore(path.join(dataDir, 'reports'), () => {
    vault.requireUnlocked();
    return vault.key;
  });
  pageCache = new PageCache({ dir: path.join(dataDir, 'page-cache'), getKey: () => (vault && vault.isUnlocked ? vault.key : null) });

  // Open the vault straight away when it is protected by your OS account.
  if (vault.exists() && !vault.needsPassword()) {
    try {
      vault.unlock();
      flushActivity(); // marks sessions left open by a crash as "end unknown"
    } catch {
      /* the window will explain the problem */
    }
  }

  registerIpc();
  createWindow();
  startAutoLockWatch();
  startIdleWatch();
  noteVersionAfterStart();
  scheduleUpdateChecks();
  runBackupIfDue();
  setInterval(() => runBackupIfDue(), 60 * 60 * 1000); // check hourly while open
});

app.on('before-quit', () => {
  clearOurClipboard();
  cancelReports();
  for (const t of tabs.values()) t.creds = null;
  // Record when each open tenant session ended.
  const now = Date.now();
  for (const partition of [...sessionLog.keys()]) endActivity(partition, now);
  if (vault) vault.lock();
});

app.on('window-all-closed', () => app.quit());

module.exports = { cleanUserAgent };
