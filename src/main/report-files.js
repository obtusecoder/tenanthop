'use strict';
// TenantHop main process: saved reports: building them again, importing everything, comparing, PDFs and report windows.
// Part of the main process; src/main.js starts it. State shared between the parts is in state.js.

const { app, BrowserWindow, session, dialog, nativeTheme, shell, Menu, screen } = require('electron');
const fs = require('fs');
const path = require('path');
const fullExport = require('../fullexport');
const { collect } = require('../report/collect');
const reportPage = require('../report/render');
const powershell = require('../powershell');
const { snapshotOf, diff: reportDiff } = require('../report/changes');
const { replay } = require('../report/replay');
const { renderClient } = require('../report/client');
const { renderMailPdf } = require('../report/mailpdf');
const { MS_HOST } = require('../report/tabs/securescore');
const { renderOverviewReport } = require('../report/overview');
const SRC_DIR = path.join(__dirname, '..'); // src/, where the app's other files are
const State = require('./state');
const Setup = require('./setup');
const MainWindow = require('./window');
const BackupJobs = require('./backup-jobs');
const ReportRuns = require('./report-runs');
const Ipc = require('./ipc');
const Tabs = require('./tabs');

// ---- building saved reports again with this version's logic, from what Microsoft answered then

// Builds one saved report again. Returns the new details, or null when it has no saved answers.
async function rebuildReport(meta) {
  const tape = State.reports.data(meta.id);
  if (!tape) return null;
  const data = await collect(replay(tape), { exchangeError: tape.exchangeError || null, billingError: tape.billingError || 'Added to TenantHop after this report was made.', tenantId: tape.tenantId || '', now: meta.createdAt });
  const snapshot = snapshotOf(data);
  let changes = null;
  try {
    const prev = State.reports.snapshotBefore(meta.tenantId, meta.createdAt);
    const ps = (prev && prev.meta && prev.meta.summary) || {};
    changes = prev ? reportDiff(prev.snap, snapshot, { checks: ps.baseline, score: ps.score ? ps.score.pct : null }) : null;
  } catch {
    /* no comparison this time */
  }
  const tenantName = (State.vault.list().find((t) => t.id === meta.tenantId) || {}).name || meta.tenantName;
  const html = reportPage.render(data, { tenantName, adminUpn: meta.adminUpn, appVersion: `${app.getVersion()} (rebuilt from the report of ${new Date(meta.createdAt).toLocaleDateString('en-GB')})`, changes });
  return State.reports.save({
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
    BackupJobs.fullBackup('before import');
  } catch {
    /* the import still only adds */
  }
  let merged = { idMap: {}, added: 0, matched: 0, activity: 0 };
  let settingsChanged = [];
  let prefs = {};
  let added = 0;
  let skipped = 0;
  await fullExport.readFull(file, password, (part) => {
    if (part.t === 'vault') merged = State.vault.mergeFull(part.data);
    else if (part.t === 'settings') {
      settingsChanged = fullExport.mergeSettings(State.settings, part.data, {
        defaults: Setup.DEFAULT_SETTINGS,
        folderExists: (d) => {
          try {
            return fs.statSync(d).isDirectory();
          } catch {
            return false;
          }
        },
      });
      if (settingsChanged.length) Setup.saveSettings();
      if (settingsChanged.includes('theme')) nativeTheme.themeSource = State.settings.theme;
    } else if (part.t === 'prefs') {
      prefs = cleanPrefs(part.data);
    } else if (part.t === 'report') {
      const meta = { ...part.meta, tenantId: merged.idMap[part.meta.tenantId] || part.meta.tenantId };
      try {
        if (State.reports.saveRaw({ meta, report: part.report, snap: part.snap, data: part.data })) added++;
        else skipped++;
      } catch {
        skipped++;
      }
    }
  });
  MainWindow.send('reports:changed', {});
  return { full: true, added: merged.added, matched: merged.matched, activity: merged.activity, reports: added, reportsSkipped: skipped, settings: settingsChanged.length, prefs };
}

async function rebuildOldReports() {
  if (rebuilding || !State.vault.isUnlocked) return;
  rebuilding = true;
  let done = 0;
  try {
    // Wait until start-up is over, so it doesn't slow down opening the app.
    await new Promise((r) => setTimeout(r, REBUILD_DELAY_MS));
    const old = State.reports
      .list()
      .filter((m) => !m.unreadable && m.hasData && m.builtWith !== app.getVersion())
      .sort((a, b) => b.createdAt - a.createdAt);
    // Each tenant's newest report first (that's the one the Overview and tenant page use), then the rest.
    const seen = new Set();
    const newest = old.filter((m) => !seen.has(m.tenantId) && seen.add(m.tenantId));
    const rest = old.filter((m) => !newest.includes(m));
    for (const m of [...newest, ...rest]) {
      if (!State.vault.isUnlocked) break;
      // Reports being run come first.
      while (ReportRuns.reportJobs.size && State.vault.isUnlocked) await new Promise((r) => setTimeout(r, 5000));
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
    MainWindow.send('reports:changed', {});
    MainWindow.send('ui:toast', { kind: 'info', text: `${done} saved report${done === 1 ? ' was' : 's were'} brought up to date with this version.` });
  }
}

// What changed between any two saved reports of the same tenant (older first).
function compareReports(olderId, newerId) {
  const list = State.reports.list();
  const a = list.find((m) => m.id === olderId);
  const b = list.find((m) => m.id === newerId);
  if (!a || !b || a.tenantId !== b.tenantId) throw new Error('BAD_INPUT');
  const [older, newer] = a.createdAt <= b.createdAt ? [a, b] : [b, a];
  const sa = State.reports.snapshot(older.id);
  const sb = State.reports.snapshot(newer.id);
  if (!sa || !sb) throw Object.assign(new Error('REPORT_TOO_OLD'), { detail: 'One of these reports was made before TenantHop kept what it needs to compare.' });
  const ps = older.summary || {};
  const r = reportDiff(sa, sb, { checks: ps.baseline, score: ps.score ? ps.score.pct : null });
  return { since: older.createdAt, until: newer.createdAt, groups: (r && r.groups) || [], count: (r && r.count) || 0 };
}

function cancelReports(tenantId) {
  for (const job of [...ReportRuns.reportJobs.values()]) {
    if (tenantId && job.tenantId !== tenantId) continue;
    job.cancelled = true;
    if (job.abort) job.abort();
    // Still waiting in the queue: take it out straight away.
    const i = ReportRuns.reportQueue.indexOf(job);
    if (i >= 0) {
      ReportRuns.reportQueue.splice(i, 1);
      ReportRuns.reportJobs.delete(job.tenantId);
      ReportRuns.reportProgress(job, { state: 'cancelled', error: 'REPORT_CANCELLED' });
      if (job.weekly) ReportRuns.weeklyJobEnded();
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
      const html = State.reports.read(id);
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

async function saveReportCopy(id, parent = State.win) {
  const meta = State.reports.list().find((m) => m.id === id);
  if (!meta || meta.unreadable) throw new Error('REPORT_MISSING');
  const html = State.reports.read(id);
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
async function saveReportPdf(id, parent = State.win) {
  const meta = State.reports.list().find((m) => m.id === id);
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
async function saveClientPdf(id, parent = State.win) {
  const meta = State.reports.list().find((m) => m.id === id);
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
  const b = State.settings.brand || {};
  let accepted = {};
  try {
    accepted = (State.vault.list().find((t) => t.id === meta.tenantId) || {}).accepted || {};
  } catch {
    /* locked */
  }
  return { by: b.name || '', logo: b.logo || '', accepted, leaveOut: Ipc.cleanLeaveOut(State.settings.licenceLeaveOut), prices: Ipc.monthlyPrices(), currency: Ipc.CURRENCIES.includes(State.settings.currency) ? State.settings.currency : '£' };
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
  const r = await dialog.showOpenDialog(State.win, { title: 'Choose a folder for the monthly summaries', defaultPath: app.getPath('documents'), properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  const folder = r.filePaths[0];
  const all = State.reports.list().filter((m) => !m.unreadable);
  const tenants = State.vault.list().filter((t) => !ids || ids.includes(t.id));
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
  State.settings.monthlyMade = monthKey(Date.now());
  Setup.saveSettings();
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
  const all = State.reports.list().filter((m) => !m.unreadable);
  return State.vault.list().map((t) => {
    const mine = all.filter((m) => m.tenantId === t.id);
    const meta = mine[0] || null;
    const prev = meta ? mine.find((m) => m.createdAt <= meta.createdAt - 21 * 864e5 && m.summary && Array.isArray(m.summary.baseline)) || null : null;
    return { name: t.name, meta, prev, accepted: t.accepted || {} };
  });
}

function overviewHtml() {
  return renderOverviewReport(overviewTenants(), {
    jobTitle: (id) => (powershell.taskById(id) || {}).title || '',
    prices: Ipc.monthlyPrices(),
    currency: State.settings.currency || '£',
    by: (State.settings.brand && State.settings.brand.name) || '',
    leaveOut: Ipc.cleanLeaveOut(State.settings.licenceLeaveOut),
  });
}

// Mail check's results as a PDF, to send to whoever manages the DNS.
async function saveMailPdf(check, parent = State.win) {
  if (!check || !Array.isArray(check.results) || !check.results.length) throw new Error('BAD_INPUT');
  const d = new Date(Number(check.checkedAt) || Date.now());
  const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const src = check.source || {};
  const who = src.from === 'tenant' && src.name ? src.name : check.results.length === 1 ? check.results[0].domain : `${check.results.length} domains`;
  const r = await dialog.showSaveDialog(parent, {
    title: 'Save the DNS changes as a PDF',
    defaultPath: path.join(app.getPath('documents'), `DNS changes - ${String(who).replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80)} - ${stamp}.pdf`),
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  });
  if (r.canceled || !r.filePath) return null;
  const b = State.settings.brand || {};
  await htmlToPdf(renderMailPdf(check, { by: b.name || '', logo: b.logo || '' }), r.filePath);
  shell.showItemInFolder(r.filePath);
  return r.filePath;
}

// The Overview page as a PDF (A4 landscape), for inside the business.
async function saveOverviewPdf(parent = State.win) {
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
  for (const w of ReportRuns.reportWindows) {
    if (w.reportId === id && !w.isDestroyed()) {
      if (w.isMinimized()) w.restore();
      if (hash) w.loadURL(`tenanthop-report://${id}/${hash}`).catch(() => {});
      w.focus();
      return;
    }
  }
  const meta = State.reports.list().find((m) => m.id === id);
  if (!meta || meta.unreadable) throw new Error('REPORT_MISSING');
  // 1500 × 860 by default, but never bigger than the screen TenantHop is on.
  const area = screen.getDisplayMatching(State.win.getBounds()).workArea;
  const w = new BrowserWindow({
    width: Math.min(1500, area.width),
    height: Math.min(860, area.height),
    minWidth: 640,
    minHeight: 400,
    title: `${meta.tenantName} – report`,
    icon: path.join(SRC_DIR, '..', 'build', 'icon.png'),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0e1012' : '#eceeef',
    autoHideMenuBar: true,
    webPreferences: { session: getReportSession(), sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false },
  });
  w.reportId = id;
  w.setMenu(null);
  w.webContents.on('did-finish-load', () => !w.isDestroyed() && w.webContents.setZoomFactor(MainWindow.textZoom()));
  ReportRuns.reportWindows.add(w);
  w.on('closed', () => ReportRuns.reportWindows.delete(w));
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
        if (State.win.isMinimized()) State.win.restore();
        State.win.show();
        State.win.focus();
        MainWindow.send('ui:tenant-action', { id: meta.tenantId, action: 'fix', preset: { task, values: clean } });
      } catch {
        /* a broken link: ignore */
      }
      return;
    }
    // "Open in TenantHop": a Microsoft settings page, in this tenant's own tab (already signed in).
    if (String(url).startsWith(`tenanthop-report://${id}/open?`)) {
      e.preventDefault();
      try {
        const target = new URL(url).searchParams.get('u') || '';
        if (target.length > 1000 || !MS_HOST.test(target)) return;
        if (State.win.isMinimized()) State.win.restore();
        State.win.show();
        State.win.focus();
        Tabs.openTenant(meta.tenantId, { url: target });
      } catch {
        /* a broken link, or the tenant has gone: ignore */
      }
      return;
    }
    if (!String(url).startsWith(`tenanthop-report://${id}`)) e.preventDefault();
  });
  // Fix and Open buttons only work inside TenantHop, so they're hidden in saved copies of the report.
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
  for (const w of ReportRuns.reportWindows) if (!w.isDestroyed()) w.close();
}

Object.assign(module.exports, { cancelReports, cleanPrefs, clientOptions, closeReportWindows, compareReports, htmlToPdf, importFull, openReportWindow, overviewHtml, overviewTenants, rebuildOldReports, reportFileName, saveClientPdf, saveMailPdf, saveMonthlyPdfs, saveOverviewPdf, saveReportCopy, saveReportPdf });
