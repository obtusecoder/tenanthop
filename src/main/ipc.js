'use strict';
// TenantHop main process: what the window can ask for, and what it is told about the app.
// Part of the main process; src/main.js starts it. State shared between the parts is in state.js.

const { app, ipcMain, clipboard, dialog, nativeTheme, shell, net } = require('electron');
const fs = require('fs');
const path = require('path');
const { Vault, DEFAULT_START_URL } = require('../vault');
const { portalLinks } = require('../portals');
const fullExport = require('../fullexport');
const { lookupTenant } = require('../lookup');
const updates = require('../updates');
const powershell = require('../powershell');
const { WHY } = require('../report/client');
const { overviewCsv } = require('../report/overview');
const State = require('./state');
const Setup = require('./setup');
const MainWindow = require('./window');
const Tabs = require('./tabs');
const Ps = require('./ps');
const TabActions = require('./tab-actions');
const Safety = require('./safety');
const BackupJobs = require('./backup-jobs');
const AppUpdates = require('./app-updates');
const ReportRuns = require('./report-runs');
const ReportFiles = require('./report-files');
const Mail = require('./mail');

// ---------------------------------------------------------------- IPC

function handle(channel, fn) {
  ipcMain.handle(channel, async (event, arg) => {
    if (!State.win || event.sender !== State.win.webContents) return { ok: false, error: 'FORBIDDEN' };
    try {
      return { ok: true, data: await fn(arg) };
    } catch (e) {
      // detail: a sentence for you (which field is missing, which tenant it reached...).
      return { ok: false, error: e && e.message ? e.message : String(e), ...(e && e.detail ? { detail: String(e.detail).slice(0, 800) } : {}) };
    }
  });
}

function appState() {
  const exists = State.vault.exists();
  return {
    checkWhy: WHY,
    stage: !exists ? 'setup' : State.vault.isUnlocked ? 'ready' : 'locked',
    needsPassword: exists ? State.vault.needsPassword() : false,
    osProtection: Setup.osProtection.available(),
    platform: process.platform,
    version: app.getVersion(),
    theme: State.settings.theme,
    autoLockMinutes: State.settings.autoLockMinutes,
    idleCloseHours: State.settings.idleCloseHours,
    checkUpdates: State.settings.checkUpdates,
    reportKeep: State.settings.reportKeep || 0,
    weekly: weeklySetting(State.settings.weekly),
    licencePrices: cleanPrices(State.settings.licencePrices),
    currency: CURRENCIES.includes(State.settings.currency) ? State.settings.currency : '£',
    licenceLeaveOut: cleanLeaveOut(State.settings.licenceLeaveOut),
    licencePeriods: cleanPeriods(State.settings.licencePeriods),
    notifications: State.settings.notifications !== false,
    pageCache: Tabs.sharedPageFilesOn(),
    pageCacheAvailable: Tabs.SHARED_PAGE_FILES_AVAILABLE,
    monthlyMade: State.settings.monthlyMade || '',
    textSize: MainWindow.textZoom(),
    brand: { name: (State.settings.brand && State.settings.brand.name) || '', logo: (State.settings.brand && State.settings.brand.logo) || '' },
    passwordDays: Setup.PASSWORD_DAYS_CHOICES.includes(Number(State.settings.passwordDays)) ? Number(State.settings.passwordDays) : 90,
    update: State.latestUpdate,
    lastUpdateCheck: State.lastUpdateCheck,
    whatsNew: State.pendingWhatsNew,
    backupDir: Setup.backupDir(),
    dataDir: Setup.dataDir,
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
  const prices = cleanPrices(State.settings.licencePrices);
  const per = cleanPeriods(State.settings.licencePeriods);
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
    State.vault.create({ password: password || null });
    BackupJobs.runBackupIfDue('first');
    return appState();
  });

  handle('vault:unlock', ({ password } = {}) => {
    State.vault.unlock(password);
    TabActions.flushActivity();
    State.viewsHidden = false;
    Tabs.layoutViews();
    BackupJobs.runBackupIfDue();
    return appState();
  });

  handle('vault:lock', () => {
    Safety.lockApp();
    return appState();
  });

  handle('security:setPassword', ({ newPassword, currentPassword }) => {
    if (newPassword && String(newPassword).length < 8) throw new Error('APP_PASSWORD_SHORT');
    State.vault.setAppPassword(newPassword || null, currentPassword);
    return appState();
  });

  handle('tenants:list', () => ({ active: State.vault.list(), deleted: State.vault.listDeleted() }));
  handle('tenants:get', (id) => State.vault.get(id));
  handle('tenants:add', (data) => State.vault.add(data));
  handle('tenants:update', ({ id, data }) => {
    const t = State.vault.update(id, data);
    const full = State.vault.get(id);
    for (const tab of Tabs.tabs.values()) {
      if (tab.tenantId !== id) continue;
      tab.name = t.name;
      const a = full.accounts.find((x) => x.id === tab.accountId);
      tab.accountLabel = Tabs.accountLabelOf(full, a);
    }
    Tabs.pushTabs();
    return t;
  });
  handle('tenants:remove', (id) => State.vault.remove(id));
  handle('tenants:restore', (id) => State.vault.restore(id));
  handle('tenants:purge', (id) => State.vault.purge(id));
  handle('tenants:emptyBin', () => State.vault.emptyBin());

  handle('clip:copy', ({ id, field, accountId }) => {
    if (!['email', 'password', 'domain'].includes(field)) throw new Error('FORBIDDEN');
    const value = field === 'domain' ? State.vault.get(id).domain : (State.vault.account(id, accountId) || {})[field];
    if (!value) throw new Error('NOTHING_TO_COPY');
    Safety.copyTemporarily(value);
    return { clearsInSeconds: Setup.CLIPBOARD_CLEAR_MS / 1000 };
  });

  handle('tabs:open', (arg) => (arg && typeof arg === 'object' ? Tabs.openTenant(arg.tenantId, { accountId: arg.accountId || undefined }) : Tabs.openTenant(arg)));
  handle('tabs:openUser', (arg) => Ps.openUser(arg || {}));
  handle('ps:menu', () => ({ ...powershell.menu(), available: !!Ps.findPowerShell(), platform: process.platform }));
  handle('ps:open', (arg) => Ps.openPowerShell(arg || {}));
  handle('ps:results', () => Ps.importPsLogs());
  handle('ps:copyScript', (arg) => {
    clipboard.writeText(Ps.psScript(arg || {}).script);
    return true;
  });
  handle('tenants:setPassword', async ({ tenantId, accountId, password, tabId } = {}) => {
    const t = State.vault.setAccountPassword(tenantId, accountId, password);
    const tab = tabId && Tabs.tabs.get(tabId);
    if (tab && tab.tenantId === tenantId && tab.accountId === accountId) await TabActions.signInAgain(tabId);
    return t;
  });
  handle('settings:passwordDays', (days) => {
    State.settings.passwordDays = Setup.PASSWORD_DAYS_CHOICES.includes(Number(days)) ? Number(days) : 90;
    Setup.saveSettings();
    return State.settings.passwordDays;
  });
  handle('settings:weekly', (w) => {
    State.settings.weekly = weeklySetting({ ...weeklySetting(State.settings.weekly), ...(w || {}), folder: weeklySetting(State.settings.weekly).folder });
    Setup.saveSettings();
    return State.settings.weekly;
  });
  handle('settings:weeklyFolder', async (clear) => {
    let folder = '';
    if (!clear) {
      const r = await dialog.showOpenDialog(State.win, { title: 'Where should weekly PDFs be saved?', properties: ['openDirectory', 'createDirectory'], defaultPath: app.getPath('documents') });
      if (r.canceled || !r.filePaths[0]) return weeklySetting(State.settings.weekly);
      folder = r.filePaths[0];
    }
    State.settings.weekly = { ...weeklySetting(State.settings.weekly), folder };
    Setup.saveSettings();
    return State.settings.weekly;
  });
  handle('settings:licencePrice', ({ name, price, per } = {}) => {
    if (typeof name === 'string' && name && name.length <= 120 && (per === 'year' || per === 'month')) {
      const periods = cleanPeriods(State.settings.licencePeriods);
      if (per === 'year') periods[name] = 'year';
      else delete periods[name];
      State.settings.licencePeriods = periods;
    }
    const p = { ...cleanPrices(State.settings.licencePrices) };
    const n = Number(price);
    if (typeof name !== 'string' || !name) throw new Error('BAD_INPUT');
    if (!price && price !== 0) delete p[name];
    else if (Number.isFinite(n) && n >= 0) {
      if (n === 0) delete p[name];
      else p[name] = n;
    } else throw new Error('BAD_INPUT');
    State.settings.licencePrices = cleanPrices(p);
    Setup.saveSettings();
    return { prices: State.settings.licencePrices, periods: cleanPeriods(State.settings.licencePeriods) };
  });
  handle('settings:licenceLeaveOut', ({ name, leaveOut } = {}) => {
    if (typeof name !== 'string' || !name || name.length > 120) throw new Error('BAD_INPUT');
    const m = cleanLeaveOut(State.settings.licenceLeaveOut);
    if (typeof leaveOut === 'boolean') m[name] = leaveOut;
    else delete m[name];
    State.settings.licenceLeaveOut = m;
    Setup.saveSettings();
    return m;
  });
  handle('settings:pageCache', (on) => {
    State.settings.pageCache = !!on;
    Setup.saveSettings();
    for (const t of Tabs.tabs.values()) (State.settings.pageCache ? Tabs.useSharedPageFiles : Tabs.stopSharedPageFiles)(t);
    return State.settings.pageCache;
  });
  handle('pagecache:stats', () => (State.pageCache ? State.pageCache.stats() : { files: 0, bytes: 0, hits: 0, misses: 0 }));
  handle('pagecache:clear', () => {
    if (State.pageCache) State.pageCache.clear();
    return true;
  });
  handle('settings:notifications', (on) => {
    State.settings.notifications = !!on;
    Setup.saveSettings();
    return State.settings.notifications;
  });
  handle('settings:currency', (c) => {
    State.settings.currency = CURRENCIES.includes(c) ? c : '£';
    Setup.saveSettings();
    return State.settings.currency;
  });
  handle('settings:brandName', (name) => {
    State.settings.brand = { ...(State.settings.brand || {}), name: String(name || '').trim().slice(0, 80) };
    Setup.saveSettings();
    return State.settings.brand;
  });
  handle('settings:brandLogo', async (clear) => {
    let logo = '';
    if (!clear) {
      const r = await dialog.showOpenDialog(State.win, { title: 'Choose your logo', properties: ['openFile'], filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg'] }] });
      if (r.canceled || !r.filePaths[0]) return State.settings.brand || {};
      const file = r.filePaths[0];
      const buf = fs.readFileSync(file);
      if (buf.length > 300 * 1024) throw Object.assign(new Error('BAD_INPUT'), { detail: 'That image is over 300 KB. Use a smaller one (a few hundred pixels wide is plenty).' });
      const png = buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
      const jpg = buf[0] === 0xff && buf[1] === 0xd8;
      if (!png && !jpg) throw Object.assign(new Error('BAD_INPUT'), { detail: 'Use a PNG or JPEG image.' });
      logo = `data:image/${png ? 'png' : 'jpeg'};base64,${buf.toString('base64')}`;
    }
    State.settings.brand = { ...(State.settings.brand || {}), logo };
    Setup.saveSettings();
    return State.settings.brand;
  });
  handle('tenants:accept', ({ tenantId, checkId, note } = {}) => State.vault.setAccepted(tenantId, checkId, note == null ? null : String(note)));
  handle('reports:run', (tenantId) => ReportRuns.startReport(tenantId));
  handle('mail:check', (arg) => Mail.runMailCheck(arg || {}));
  handle('mail:pdf', (check) => ReportFiles.saveMailPdf(check));
  handle('mail:tenantDomains', (tenantId) => {
    const r = Mail.tenantMailDomains(tenantId);
    return { domains: r.domains, reportAt: r.reportAt, dkimKnown: r.dkim.size > 0 };
  });
  handle('clip:text', (text) => {
    clipboard.writeText(String(text || '').slice(0, 50000));
  });
  handle('reports:runMany', (arg) => (Array.isArray(arg) ? ReportRuns.startReports(arg) : ReportRuns.startReports(arg && arg.ids, { weekly: !!(arg && arg.weekly) })));
  handle('reports:pdf', (id) => ReportFiles.saveReportPdf(id));
  handle('reports:clientPdf', (id) => ReportFiles.saveClientPdf(id));
  handle('reports:monthlyPdfs', (ids) => ReportFiles.saveMonthlyPdfs(Array.isArray(ids) ? ids.map(String) : null));
  handle('reports:compare', ({ older, newer } = {}) => ReportFiles.compareReports(older, newer));
  handle('reports:rebuildOld', () => {
    ReportFiles.rebuildOldReports();
    return true;
  });
  handle('reports:overviewPdf', () => ReportFiles.saveOverviewPdf());
  handle('reports:overviewCsv', async (kind) => {
    const NAMES = { security: 'security checks', licences: 'licences', renewals: 'renewals', changes: 'changes', mailboxes: 'mailboxes nearly full', billing: 'billing', comingup: 'coming up' };
    if (!NAMES[kind]) throw new Error('BAD_INPUT');
    const r = await dialog.showSaveDialog(State.win, {
      title: `Export ${NAMES[kind]}`,
      defaultPath: path.join(app.getPath('documents'), `TenantHop ${NAMES[kind]} ${today()}.csv`),
      filters: [{ name: 'CSV spreadsheet (opens in Excel)', extensions: ['csv'] }],
    });
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, overviewCsv(ReportFiles.overviewTenants(), kind, { prices: monthlyPrices(), leaveOut: cleanLeaveOut(State.settings.licenceLeaveOut) }));
    return r.filePath;
  });
  handle('reports:search', (q) => State.reports.search(String(q || '').slice(0, 100)));
  handle('settings:reportKeep', (n) => {
    State.settings.reportKeep = Setup.REPORT_KEEP_CHOICES.includes(Number(n)) ? Number(n) : 0;
    Setup.saveSettings();
    const removed = State.settings.reportKeep ? State.reports.prune(State.settings.reportKeep) : 0;
    return { keep: State.settings.reportKeep, removed };
  });
  handle('reports:cancel', (tenantId) => ReportFiles.cancelReports(tenantId));
  handle('reports:running', () => ReportRuns.runningReports());
  handle('reports:list', () => State.reports.list());
  handle('reports:open', (arg) => (arg && typeof arg === 'object' ? ReportFiles.openReportWindow(arg.id, arg.part) : ReportFiles.openReportWindow(arg)));
  handle('reports:save', (id) => ReportFiles.saveReportCopy(id));
  handle('reports:remove', (id) => {
    for (const w of ReportRuns.reportWindows) if (w.reportId === id && !w.isDestroyed()) w.close();
    State.reports.remove(id);
  });
  handle('tabs:close', (id) => TabActions.closeTab(id));
  handle('tabs:closeAll', () => TabActions.closeAllTabs());
  handle('tabs:select', (id) => Tabs.selectTab(id));
  handle('tabs:uncover', (id) => {
    const tab = Tabs.tabs.get(id);
    if (tab) Tabs.uncover(tab);
  });
  handle('tabs:signInAgain', (id) => TabActions.signInAgain(id));
  handle('tabs:zoom', ({ id, action }) => {
    const tab = Tabs.tabs.get(id);
    if (tab && ['in', 'out', 'reset'].includes(action)) TabActions.zoomTab(tab, action);
  });
  handle('tabs:find', ({ id, text, forward = true, newSearch = true }) => {
    const tab = Tabs.tabs.get(id);
    if (!tab || tab.view.webContents.isDestroyed()) return;
    const wc = tab.view.webContents;
    if (!text) {
      wc.stopFindInPage('clearSelection');
      MainWindow.send('tabs:found', { tabId: id, active: 0, matches: 0 });
      return;
    }
    wc.findInPage(String(text).slice(0, 200), { forward: !!forward, findNext: !!newSearch });
  });
  handle('tabs:stopFind', (id) => {
    const tab = Tabs.tabs.get(id);
    if (tab && !tab.view.webContents.isDestroyed()) tab.view.webContents.stopFindInPage('clearSelection');
  });
  handle('tabs:portals', ({ id, x, y }) => TabActions.showPortalsMenu(id, x, y));
  handle('tabs:openAt', ({ tenantId, key, accountId }) => Tabs.openTenantAt(tenantId, key, accountId || undefined));
  handle('tenants:menu', ({ id, x, y, count }) => Ps.showTenantMenu(id, x, y, count));
  handle('portals:list', (tenantId) => {
    let domain = '';
    try {
      domain = tenantId ? Tabs.portalDomain(State.vault.get(tenantId)) : '';
    } catch {
      /* unknown tenant: generic links */
    }
    return portalLinks(domain).map(({ key, short, label, words }) => ({ key, short, label, words }));
  });
  handle('tenants:lookup', (domain) => lookupTenant(domain, (url, opts) => net.fetch(url, opts)));
  handle('activity:list', ({ days = 90 } = {}) => State.vault.activityRecent({ days: Math.max(1, Math.min(365, Number(days) || 90)) }));
  handle('activity:clear', () => State.vault.clearActivity());
  handle('activity:export', async () => {
    const text = State.vault.exportActivityCSV();
    const r = await dialog.showSaveDialog(State.win, {
      title: 'Export activity',
      defaultPath: `TenantHop-activity-${today()}.csv`,
      filters: [{ name: 'CSV spreadsheet', extensions: ['csv'] }],
    });
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, '\uFEFF' + text);
    return r.filePath;
  });
  handle('win:fullscreen', () => {
    State.win.setFullScreen(!State.win.isFullScreen());
    return State.win.isFullScreen();
  });
  handle('tabs:nav', ({ id, action }) => {
    const tab = Tabs.tabs.get(id);
    if (!tab || tab.view.webContents.isDestroyed()) return;
    const wc = tab.view.webContents;
    if (action === 'back' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
    if (action === 'forward' && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
    if (action === 'reload') wc.reload();
    if (action === 'home') {
      let start = DEFAULT_START_URL;
      try {
        start = State.vault.get(tab.tenantId).startUrl || DEFAULT_START_URL;
      } catch {
        /* tenant deleted meanwhile */
      }
      wc.loadURL(start).catch(() => {});
    }
  });
  handle('tabs:bounds', (r) => {
    // The window's page is drawn at the text size, so its measurements are scaled to the window.
    const z = MainWindow.textZoom();
    State.viewBounds = {
      x: Math.max(0, Math.round(r.x * z)),
      y: Math.max(0, Math.round(r.y * z)),
      width: Math.max(0, Math.round(r.width * z)),
      height: Math.max(0, Math.round(r.height * z)),
    };
    Tabs.layoutViews();
  });
  handle('tabs:hide', (hidden) => {
    State.viewsHidden = !!hidden || (State.vault && !State.vault.isUnlocked);
    Tabs.layoutViews();
    if (!State.viewsHidden) Tabs.focusActiveTab();
  });

  handle('settings:textSize', (size) => {
    if (!MainWindow.TEXT_SIZES.includes(Number(size))) throw new Error('BAD_VALUE');
    State.settings.textSize = Number(size);
    Setup.saveSettings();
    State.win.webContents.setZoomFactor(MainWindow.textZoom());
    for (const w of ReportRuns.reportWindows) if (!w.isDestroyed()) w.webContents.setZoomFactor(MainWindow.textZoom());
    try {
      State.win.setTitleBarOverlay(MainWindow.overlayColors());
    } catch {
      /* not on every system */
    }
    return State.settings.textSize;
  });
  handle('settings:theme', (theme) => {
    if (!['system', 'light', 'dark'].includes(theme)) throw new Error('BAD_VALUE');
    State.settings.theme = theme;
    nativeTheme.themeSource = theme;
    Setup.saveSettings();
    return theme;
  });
  handle('settings:idleClose', (hours) => {
    State.settings.idleCloseHours = [0, 1, 2, 4, 8].includes(Number(hours)) ? Number(hours) : 4;
    Setup.saveSettings();
    return State.settings.idleCloseHours;
  });
  handle('settings:checkUpdates', (on) => {
    State.settings.checkUpdates = !!on;
    Setup.saveSettings();
    if (State.settings.checkUpdates) AppUpdates.checkForUpdates();
    return State.settings.checkUpdates;
  });
  handle('app:checkUpdates', () => AppUpdates.checkForUpdates({ manual: true }));
  handle('app:installUpdate', () => AppUpdates.installUpdate());
  handle('app:whatsNewSeen', () => {
    State.pendingWhatsNew = null;
  });
  handle('app:changelog', () => AppUpdates.loadChangelog());
  handle('app:dataCheck', () => AppUpdates.savedDataCheck());
  handle('app:openRelease', (url) => {
    if (!updates.isReleaseUrl(url)) throw new Error('FORBIDDEN');
    return shell.openExternal(url);
  });
  handle('settings:autoLock', (mins) => {
    State.settings.autoLockMinutes = Math.max(0, Math.min(240, Number(mins) || 0));
    Setup.saveSettings();
    return State.settings.autoLockMinutes;
  });

  // ---- export / import
  handle('data:exportEncrypted', async (password) => {
    const text = State.vault.exportEncrypted(password);
    const r = await dialog.showSaveDialog(State.win, {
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
    const r = await dialog.showSaveDialog(State.win, {
      title: 'Save full export',
      defaultPath: `TenantHop-full-export-${today()}.tenanthop`,
      filters: [{ name: 'TenantHop export', extensions: ['tenanthop'] }],
    });
    if (r.canceled || !r.filePath) return null;
    const list = want.reports ? State.reports.list().filter((m) => !m.unreadable) : [];
    // Only the parts ticked: tenants (with or without their accepted checks), Activity.
    const all = State.vault.fullData();
    const data = {
      ...all,
      tenants: want.tenants ? all.tenants.map((t) => (want.accepted ? t : { ...t, accepted: {} })) : want.accepted ? all.tenants.map((t) => ({ id: t.id, name: t.name, email: t.email, tenantId: t.tenantId, accepted: t.accepted || {}, onlyAccepted: true })) : [],
      activity: want.activity ? all.activity || [] : [],
    };
    function* reportParts() {
      for (const m of list) yield State.reports.rawParts(m.id);
    }
    const out = await fullExport.writeFull(r.filePath, { password, appVersion: app.getVersion(), vault: data, settings: want.settings ? State.settings : {}, prefs: want.settings ? ReportFiles.cleanPrefs(prefs) : {}, reports: reportParts() });
    return { file: r.filePath, ...out };
  });

  handle('data:exportCSV', async () => {
    const text = State.vault.exportCSV();
    const r = await dialog.showSaveDialog(State.win, {
      title: 'Save as spreadsheet (NOT encrypted)',
      defaultPath: `TenantHop-export-${today()}.csv`,
      filters: [{ name: 'CSV spreadsheet', extensions: ['csv'] }],
    });
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, '﻿' + text, { mode: 0o600 });
    return r.filePath;
  });

  handle('data:pickImport', async () => {
    const r = await dialog.showOpenDialog(State.win, {
      title: 'Import tenants',
      properties: ['openFile'],
      filters: [
        { name: 'TenantHop export, CSV or Bitwarden export', extensions: ['tenanthop', 'csv', 'txt', 'json'] },
        { name: 'All files', extensions: ['*'] },
      ],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    const file = r.filePaths[0];
    State.lastImportPath = file;
    if (fullExport.isFullExport(file)) return { file: path.basename(file), format: 'full' };
    if (fs.statSync(file).size > 20 * 1024 * 1024) throw new Error('FILE_TOO_BIG');
    return { file: path.basename(file), format: Vault.detectFormat(fs.readFileSync(file, 'utf8')) };
  });

  handle('data:import', async ({ password } = {}) => {
    if (!State.lastImportPath) throw new Error('NO_FILE');
    if (fullExport.isFullExport(State.lastImportPath)) {
      const result = await ReportFiles.importFull(State.lastImportPath, password);
      State.lastImportPath = null;
      return result;
    }
    const result = State.vault.import(fs.readFileSync(State.lastImportPath, 'utf8'), { password });
    State.lastImportPath = null;
    return result;
  });

  // ---- backups
  handle('backups:list', () => {
    State.backups.setDir(Setup.backupDir());
    return { dir: State.backups.dir, copyDir: State.settings.backupCopyDir || '', reports: State.backups.reportIds().length, items: State.backups.list().map(({ file, created, reason }) => ({ file, created, reason })) };
  });
  handle('backups:now', () => BackupJobs.fullBackup('manual'));
  handle('backups:inspect', (file) => BackupJobs.inspectBackup(String(file || '')));
  handle('backups:restoreParts', ({ file, parts } = {}) => BackupJobs.restoreParts(String(file || ''), parts || {}));
  handle('backups:copyFolder', async (clear) => {
    if (clear) {
      State.settings.backupCopyDir = '';
      Setup.saveSettings();
      return '';
    }
    const r = await dialog.showOpenDialog(State.win, { title: 'Choose a second folder for backups (OneDrive, a network folder)', properties: ['openDirectory', 'createDirectory'], defaultPath: State.settings.backupCopyDir || app.getPath('documents') });
    if (r.canceled || !r.filePaths[0]) return null;
    if (!Setup.isWritable(r.filePaths[0])) throw new Error('FOLDER_NOT_WRITABLE');
    if (path.resolve(r.filePaths[0]) === path.resolve(Setup.backupDir())) throw Object.assign(new Error('BAD_INPUT'), { detail: "That's the backup folder itself. Choose somewhere else, ideally not on this computer's own drive." });
    State.settings.backupCopyDir = r.filePaths[0];
    Setup.saveSettings();
    BackupJobs.fullBackup('manual');
    return State.settings.backupCopyDir;
  });
  handle('backups:openFolder', () => shell.openPath(Setup.backupDir()));
  handle('backups:changeFolder', async () => {
    const r = await dialog.showOpenDialog(State.win, {
      title: 'Choose backup folder',
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: Setup.backupDir(),
    });
    if (r.canceled || !r.filePaths[0]) return null;
    if (!Setup.isWritable(r.filePaths[0])) throw new Error('FOLDER_NOT_WRITABLE');
    State.settings.backupDir = r.filePaths[0];
    Setup.saveSettings();
    State.backups.setDir(Setup.backupDir());
    BackupJobs.runBackupIfDue();
    return State.backups.dir;
  });
  handle('backups:restore', async (file) => {
    State.backups.setDir(Setup.backupDir());
    const snap = State.backups.read(file);
    const safety = State.vault.snapshot();
    fs.writeFileSync(path.join(Setup.dataDir, 'before-restore.json'), JSON.stringify(safety), { mode: 0o600 });
    ReportFiles.cancelReports(); // the restored logins may use a different key
    ReportFiles.closeReportWindows();
    await TabActions.closeAllTabs();
    State.vault.writeSnapshot(snap);
    if (!State.vault.needsPassword()) {
      try {
        State.vault.unlock();
      } catch (e) {
        // Backup can't be opened on this computer: put things back as they were.
        State.vault.writeSnapshot(safety);
        if (!State.vault.needsPassword()) State.vault.unlock();
        throw new Error(e.message === 'OS_KEY_MISMATCH' ? 'BACKUP_OTHER_COMPUTER' : e.message);
      }
    }
    return appState();
  });
}

Object.assign(module.exports, { CURRENCIES, appState, cleanLeaveOut, monthlyPrices, registerIpc });
