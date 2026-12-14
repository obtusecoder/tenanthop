'use strict';
// TenantHop main process: the Activity log, and what you do with tabs: open more, sign in again, zoom, close.
// Part of the main process; src/main.js starts it. State shared between the parts is in state.js.

const { session, Menu } = require('electron');
const { DEFAULT_START_URL } = require('../vault');
const { portalLinks } = require('../portals');
const State = require('./state');
const Setup = require('./setup');
const Tabs = require('./tabs');
const Ps = require('./ps');

// ---------------------------------------------------------------- activity log

const sessionLog = new Map(); // tenant session (partition) -> activity entry id
const pendingEnds = []; // sessions that closed while TenantHop was locked

function startActivity(partition, tenantId, name) {
  try {
    sessionLog.set(partition, State.vault.activityStart(tenantId, name));
  } catch {
    /* activity is best-effort; never block signing in */
  }
}

function endActivity(partition, at = Date.now()) {
  const id = sessionLog.get(partition);
  if (!id) return;
  sessionLog.delete(partition);
  if (State.vault && State.vault.isUnlocked) {
    try {
      State.vault.activityEnd(id, at);
    } catch {
      /* best-effort */
    }
  } else {
    pendingEnds.push({ id, at });
  }
}

function flushActivity() {
  if (!State.vault || !State.vault.isUnlocked) return;
  try {
    while (pendingEnds.length) {
      const { id, at } = pendingEnds.shift();
      State.vault.activityEnd(id, at);
    }
    State.vault.closeDanglingActivity(new Set(sessionLog.values()));
  } catch {
    /* best-effort */
  }
}

// Extra tab in the same tenant session (pop-up links and the Admin centres menu).
function openChildTab(parent, url) {
  const child = Tabs.createTabView({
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
  Tabs.selectTab(child.id);
  return child;
}

// "Sign in again": signs this tenant out completely, then signs in fresh with auto-fill.
async function signInAgain(id) {
  const tab = Tabs.tabs.get(id);
  if (!tab || tab.view.webContents.isDestroyed()) return;
  const tenant = State.vault.get(tab.tenantId);
  let account = null;
  try {
    account = State.vault.account(tab.tenantId, tab.accountId);
  } catch {
    account = State.vault.account(tab.tenantId); // that account was removed: use the main one
  }
  const sign = Tabs.signInFor(account);
  // Whether a page may use passkeys is fixed when its tab is made. If that changed (the
  // account was switched to or from passkey sign-in), sign in again in a fresh tab instead.
  if (!!sign.allowPasskeys !== !!tab.allowPasskeys) {
    for (const t of [...Tabs.tabs.values()].filter((x) => x.partition === tab.partition)) await closeTab(t.id);
    Tabs.openTenant(tab.tenantId, { accountId: account ? account.id : undefined });
    return;
  }
  // If the tab's account was removed, it now signs in as the main account: say so.
  tab.accountId = account ? account.id : null;
  tab.accountLabel = Tabs.accountLabelOf(tenant, account);
  for (const t of Tabs.tabs.values()) {
    if (t.partition !== tab.partition) continue;
    t.accountId = tab.accountId;
    t.accountLabel = tab.accountLabel;
    t.passkey = sign.passkey;
  }
  await wipeSession(tab.partition);
  Tabs.setCreds(tab, sign.creds);
  Tabs.layoutViews();
  Tabs.pushTabs();
  tab.view.webContents.loadURL(tenant.startUrl || DEFAULT_START_URL).catch(() => {});
}

function zoomTab(tab, action) {
  const wc = tab.view.webContents;
  if (wc.isDestroyed()) return;
  if (action === 'in') tab.zoom = Math.min(Setup.ZOOM_MAX, tab.zoom + 0.5);
  else if (action === 'out') tab.zoom = Math.max(Setup.ZOOM_MIN, tab.zoom - 0.5);
  else tab.zoom = 0;
  wc.setZoomLevel(tab.zoom);
  Tabs.pushTabs();
}

function showPortalsMenu(id, x, y) {
  const tab = Tabs.tabs.get(id);
  if (!tab) return;
  let domain = '';
  try {
    domain = Tabs.portalDomain(State.vault.get(tab.tenantId));
  } catch {
    /* tenant deleted meanwhile */
  }
  const items = portalLinks(domain).map((p) => ({ label: p.label, click: Ps.safely(() => openChildTab(tab, p.url)) }));
  Menu.buildFromTemplate(items).popup({ window: State.win, x: Math.round(x), y: Math.round(y) });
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
  const tab = Tabs.tabs.get(id);
  if (!tab) return;
  Tabs.tabs.delete(id);
  clearTimeout(tab.credsTimer);
  clearInterval(tab.rejectTimer);
  tab.creds = null;
  try {
    State.win.contentView.removeChildView(tab.view);
  } catch {
    /* window closing */
  }
  if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close();

  // A tenant's sign-in is wiped once its last tab (including pop-out tabs) closes.
  const stillUsed = [...Tabs.tabs.values()].some((t) => t.partition === tab.partition);
  if (!stillUsed) {
    endActivity(tab.partition);
    await wipeSession(tab.partition);
  }

  if (State.activeTabId === id) {
    const order = [...Tabs.tabs.values()];
    const parent = tab.parentId && Tabs.tabs.get(tab.parentId);
    Tabs.selectTab(parent ? parent.id : order.length ? order[order.length - 1].id : null);
  } else {
    Tabs.pushTabs();
  }
}

async function closeAllTabs() {
  for (const id of [...Tabs.tabs.keys()]) await closeTab(id);
}

function cycleTab(dir) {
  const ids = [null, ...Tabs.tabs.keys()];
  const i = ids.indexOf(State.activeTabId);
  Tabs.selectTab(ids[(i + dir + ids.length) % ids.length]);
}

Object.assign(module.exports, { closeAllTabs, closeTab, cycleTab, endActivity, flushActivity, openChildTab, sessionLog, showPortalsMenu, signInAgain, startActivity, zoomTab });
