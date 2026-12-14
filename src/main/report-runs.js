'use strict';
// TenantHop main process: running tenant reports: the queue, signing in one at a time, notifications and weekly reports.
// Part of the main process; src/main.js starts it. State shared between the parts is in state.js.

const { app, session, net, Notification } = require('electron');
const fs = require('fs');
const path = require('path');
const autofill = require('../autofill');
const reportSignIn = require('../report/signin');
const { graphClient, exchangeClient, billingClient } = require('../report/api');
const { collect } = require('../report/collect');
const reportPage = require('../report/render');
const { authority: reportAuthority } = require('../report/oauth');
const { checkTenant, cannotIdentify } = require('../report/tenantcheck');
const { snapshotOf, diff: reportDiff } = require('../report/changes');
const { recorder } = require('../report/replay');
const { renderClient } = require('../report/client');
const { makeDns } = require('../dnsquery');
const { makeRdap } = require('../report/rdap');
const State = require('./state');
const MainWindow = require('./window');
const Tabs = require('./tabs');
const ReportFiles = require('./report-files');
const { plural } = require('../words');

// ---------------------------------------------------------------- tenant reports

const reportJobs = new Map(); // tenantId -> running job
const reportWindows = new Set();
// reports: shared, in state.js — ReportStore, set up when the app starts
const SIGNED_IN_WAIT_MS = 10 * 60 * 1000;

function reportProgress(job, patch) {
  Object.assign(job.status, patch);
  MainWindow.send('report:progress', { ...job.status });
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
      if (!Tabs.tabs.has(tab.id) || wc.isDestroyed()) return done(reject, new Error('REPORT_TAB_CLOSED'));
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
  const tenant = State.vault.get(tenantId);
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
  MainWindow.send('report:progress', { ...job.status });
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
    const meta = await runReport(job, State.vault.get(job.tenantId));
    reportProgress(job, { state: 'done', step: 'Ready', reportId: meta.id });
    batchDone++;
    const urgent = (meta.summary && meta.summary.urgent) || [];
    if (urgent.length) notify(`${meta.tenantName}: ${plural(urgent.length, 'change')} to check`, urgent.join('\n'), { tenantId: meta.tenantId, always: true });
    if (job.weekly) {
      weeklyMade++;
      await saveWeeklyClientPdf(meta);
    }
    // Only a report run on its own opens by itself; with several, they're on the Reports page.
    if (job.alone) {
      try {
        ReportFiles.openReportWindow(meta.id);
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
  if (State.settings.notifications === false) return;
  if (!always && State.win && !State.win.isDestroyed() && State.win.isFocused() && !State.win.isMinimized()) return;
  try {
    if (!Notification.isSupported()) return;
    const n = new Notification({ title, body: String(body || '').slice(0, 250), silent: false });
    n.on('click', () => {
      if (!State.win || State.win.isDestroyed()) return;
      if (State.win.isMinimized()) State.win.restore();
      State.win.show();
      State.win.focus();
      if (tenantId) MainWindow.send('ui:tenant-action', { id: tenantId, action: 'page' });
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
  if (weeklyMade && !(State.settings.weekly && State.settings.weekly.folder)) notify('Weekly reports done', `${weeklyMade} report${weeklyMade === 1 ? ' is' : 's are'} ready. The Overview shows what to look at.`, { always: true });
  if (weeklyMade) saveWeeklyOverviewPdf();
  weeklyMade = 0;
}

function weeklyFolderToday() {
  const dir = State.settings.weekly && State.settings.weekly.folder;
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
    await ReportFiles.htmlToPdf(renderClient(meta, ReportFiles.clientOptions(meta)), path.join(dir, ReportFiles.reportFileName(meta).replace(/\.html$/, ' - summary.pdf')));
  } catch (e) {
    MainWindow.send('ui:toast', { kind: 'error', text: `The weekly summary for ${meta.tenantName} couldn't be saved: ${e.message}` });
  }
}

async function saveWeeklyOverviewPdf() {
  try {
    const dir = weeklyFolderToday();
    if (!dir) return;
    await ReportFiles.htmlToPdf(ReportFiles.overviewHtml(), path.join(dir, 'Client security overview.pdf'), { landscape: true });
    MainWindow.send('ui:toast', { kind: 'info', text: `Weekly reports done. The PDFs are in ${dir}.` });
    notify('Weekly reports done', `The overview and client summaries are in ${dir}.`, { always: true });
  } catch (e) {
    MainWindow.send('ui:toast', { kind: 'error', text: `The weekly overview couldn't be saved: ${e.message}` });
  }
}

async function runReport(job, tenant) {
  const unclear = cannotIdentify(tenant, State.vault.list());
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
  let tab = (main && Tabs.mainTabFor(tenant.id, main.id)) || Tabs.mainTabFor(tenant.id);
  if (!tab) {
    Tabs.openTenant(tenant.id, { accountId: main && main.id });
    tab = Tabs.mainTabFor(tenant.id, main && main.id);
    reportProgress(job, { step: 'Waiting for you to finish signing in' });
  }
  await waitForSignIn(tab, job);
  if (job.cancelled) throw new Error('REPORT_CANCELLED');

  let account = null;
  try {
    account = State.vault.account(tenant.id, tab.accountId);
  } catch {
    account = main || null;
  }
  const loginHint = (account && account.email) || tenant.email;
  const ses = session.fromPartition(tab.partition);
  const authOpts = { ses, parent: State.win, tenantName: tenant.name, tenant: reportAuthority(tenant), loginHint, allowPasskeys: Tabs.signInFor(account).allowPasskeys, job };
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
  const initial = Tabs.tenantDomains(tenant).find((d) => /onmicrosoft\.com$/i.test(d)) || '';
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
    savedDomains: Tabs.tenantDomains(tenant),
    tokenTid: tid,
    orgId: data.org && data.org.id,
    orgName: data.org && data.org.name,
    orgDomains: (data.domains || []).map((d) => d.name),
  });
  if (!check.ok) throw Object.assign(new Error('REPORT_WRONG_TENANT'), { detail: check.why });
  if (!tenant.tenantId && check.tenantId && Tabs.tenantDomains(tenant).length) {
    try {
      State.vault.update(tenant.id, { tenantId: check.tenantId });
    } catch {
      /* not saved this time */
    }
  }
  const adminUpn = graphToken.upn || loginHint;
  // Compare with this tenant's previous report, if there is one.
  const snapshot = snapshotOf(data);
  let changes = null;
  try {
    const prev = State.reports.latestSnapshot(tenant.id);
    const ps = (prev && prev.meta && prev.meta.summary) || {};
    changes = prev ? reportDiff(prev.snap, snapshot, { checks: ps.baseline, score: ps.score ? ps.score.pct : null }) : null;
  } catch {
    /* no comparison this time */
  }
  const html = reportPage.render(data, { tenantName: tenant.name, adminUpn, appVersion: app.getVersion(), changes });
  const meta = State.reports.save({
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
  if (State.settings.reportKeep) State.reports.prune(State.settings.reportKeep, tenant.id);
  return meta;
}

Object.assign(module.exports, { reportJobs, reportProgress, reportQueue, reportWindows, runningReports, startReport, startReports, waitForSignIn, weeklyJobEnded });
