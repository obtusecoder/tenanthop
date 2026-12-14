'use strict';
// TenantHop main process: tenant tabs: their private sessions, shared page files, filling in sign-ins, and opening a tenant.
// Part of the main process; src/main.js starts it. State shared between the parts is in state.js.

const { WebContentsView, session, clipboard, Menu } = require('electron');
const path = require('path');
const { DEFAULT_START_URL } = require('../vault');
const autofill = require('../autofill');
const { portalByKey } = require('../portals');
const { attach: attachPageCache } = require('../pagecache');
const SRC_DIR = path.join(__dirname, '..'); // src/, where the app's other files are
const State = require('./state');
const Setup = require('./setup');
const MainWindow = require('./window');
const Ps = require('./ps');
const TabActions = require('./tab-actions');

// ---------------------------------------------------------------- tabs

const tabs = new Map(); // tabId -> tab
let tabCounter = 0;
// activeTabId: shared, in state.js — null = home screen
State.viewBounds = { x: 0, y: 0, width: 0, height: 0 };
State.viewsHidden = false; // true while a dialog or the lock screen is showing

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
// pageCache: shared, in state.js
// Turned off in 2.4.1 while a stuck sign-in was looked into. Back in 2.5.0, now checked before
// every release against Microsoft's real sign-in page (test/electron/cache-live.js), with tabs
// opened and closed in turn. Off unless turned on in Settings.
const SHARED_PAGE_FILES_AVAILABLE = true;
function sharedPageFilesOn() {
  return SHARED_PAGE_FILES_AVAILABLE && State.settings.pageCache === true;
}
function useSharedPageFiles(tab) {
  if (!State.pageCache || !sharedPageFilesOn() || tab.cacheOff || tab.view.webContents.isDestroyed()) return;
  tab.cacheOff = attachPageCache(tab.view.webContents.debugger, State.pageCache);
}
function stopSharedPageFiles(tab) {
  if (tab.cacheOff) tab.cacheOff();
  tab.cacheOff = null;
}

function pushTabs() {
  if (pushTimer) return;
  pushTimer = setTimeout(() => {
    pushTimer = null;
    MainWindow.send('tabs:changed', { tabs: [...tabs.values()].map(tabInfo), activeTabId: State.activeTabId });
  }, 16);
}

function layoutViews() {
  for (const t of tabs.values()) {
    const show = !State.viewsHidden && !t.covered && t.id === State.activeTabId && State.viewBounds.width > 0;
    t.view.setVisible(show);
    if (show) t.view.setBounds(State.viewBounds);
  }
}

function focusActiveTab() {
  const t = tabs.get(State.activeTabId);
  if (t && !State.viewsHidden && !t.covered) t.view.webContents.focus();
}

function selectTab(id) {
  State.activeTabId = id && tabs.has(id) ? id : null;
  if (State.activeTabId) tabs.get(State.activeTabId).lastUsed = Date.now();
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
    }, Setup.CREDS_FORGET_MS);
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
    if (!tabs.has(tab.id) || wc.isDestroyed() || Date.now() - started > Setup.REJECT_WATCH_MS) return clearInterval(timer);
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
          email = (State.vault.account(tab.tenantId, tab.accountId) || {}).email || '';
        } catch {
          /* tenant or account deleted meanwhile */
        }
        MainWindow.send('tabs:password-rejected', { tabId: tab.id, tenantId: tab.tenantId, accountId: tab.accountId, name: tab.name, accountLabel: tab.accountLabel, email });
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
      preload: path.join(SRC_DIR, 'tab-preload.js'),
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
  State.win.contentView.addChildView(view);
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
  if (tab.id === State.activeTabId) focusActiveTab();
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
      const password = tab.loginLoads <= Setup.PASSWORD_FILL_LOADS ? tab.creds.password : '';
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
    if (/^https?:\/\//i.test(url)) TabActions.openChildTab(tab, url);
    return { action: 'deny' };
  });

  // Zoom is remembered per tab and re-applied when the page changes.
  wc.on('did-navigate', () => {
    if (tab.zoom) wc.setZoomLevel(tab.zoom);
  });
  wc.on('zoom-changed', (_e, direction) => TabActions.zoomTab(tab, direction === 'in' ? 'in' : 'out'));
  wc.on('found-in-page', (_e, r) => {
    if (r.finalUpdate) MainWindow.send('tabs:found', { tabId: tab.id, active: r.activeMatchOrdinal, matches: r.matches });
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
    Menu.buildFromTemplate(items).popup({ window: State.win });
  });

  // Keyboard shortcuts also work while you are typing inside a tenant page.
  wc.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    tab.lastUsed = Date.now();
    const key = input.key.toLowerCase();
    if (input.control || input.meta) {
      if (key === 'w') {
        e.preventDefault();
        TabActions.closeTab(tab.id);
      } else if (key === 'tab') {
        e.preventDefault();
        TabActions.cycleTab(input.shift ? -1 : 1);
      } else if (key === 'k') {
        e.preventDefault();
        MainWindow.send('ui:palette');
        State.win.webContents.focus();
      } else if (/^[1-9]$/.test(key)) {
        e.preventDefault();
        Ps.selectTabByNumber(Number(key));
      } else if (key === 'f') {
        e.preventDefault();
        MainWindow.send('ui:find', { tabId: tab.id });
        State.win.webContents.focus();
      } else if (key === '=' || key === '+') {
        e.preventDefault();
        TabActions.zoomTab(tab, 'in');
      } else if (key === '-' || key === '_') {
        e.preventDefault();
        TabActions.zoomTab(tab, 'out');
      } else if (key === '0') {
        e.preventDefault();
        TabActions.zoomTab(tab, 'reset');
      } else if (key === 'r') {
        e.preventDefault();
        wc.reload();
      }
    } else if (key === 'f5') {
      e.preventDefault();
      wc.reload();
    } else if (key === 'f11') {
      e.preventDefault();
      State.win.setFullScreen(!State.win.isFullScreen());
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
    if (url) return TabActions.openChildTab(existing, url).id;
    selectTab(existing.id);
    return existing.id;
  }
  const tenant = State.vault.get(tenantId);
  const account = State.vault.account(tenantId, accountId);
  State.vault.touch(tenantId);
  const label = accountLabelOf(tenant, account);
  const partition = `tenanthop-${tenantId}-${account ? account.id : 'none'}-${Date.now()}-${tabCounter + 1}`;
  TabActions.startActivity(partition, tenantId, label ? `${tenant.name} (${label})` : tenant.name);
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
  const tenant = State.vault.get(tenantId);
  const portal = portalByKey(key, portalDomain(tenant));
  if (!portal) throw new Error('NOT_FOUND');
  return openTenant(tenantId, { url: portal.url, accountId });
}

Object.assign(module.exports, { SHARED_PAGE_FILES_AVAILABLE, accountLabelOf, cleanUserAgent, createTabView, focusActiveTab, layoutViews, mainTabFor, openTenant, openTenantAt, portalDomain, pushTabs, selectTab, setCreds, sharedPageFilesOn, signInFor, stopSharedPageFiles, tabs, tenantDomains, uncover, useSharedPageFiles });
