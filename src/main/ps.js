'use strict';
// TenantHop main process: PowerShell windows (signed in by TenantHop), their log, and the tenant right-click menu.
// Part of the main process; src/main.js starts it. State shared between the parts is in state.js.

const { app, session, clipboard, Menu, net } = require('electron');
const fs = require('fs');
const crypto = require('crypto');
const path = require('path');
const { spawn } = require('child_process');
const { portalLinks, userPageFor, sharePointAdminUrl } = require('../portals');
const reportSignIn = require('../report/signin');
const { authority: reportAuthority } = require('../report/oauth');
const { cannotIdentify } = require('../report/tenantcheck');
const powershell = require('../powershell');
const State = require('./state');
const Setup = require('./setup');
const MainWindow = require('./window');
const Tabs = require('./tabs');
const Safety = require('./safety');
const ReportRuns = require('./report-runs');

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
  const domains = Tabs.tenantDomains(tenant);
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
  const account = State.vault.account(tenant.id, accountId || undefined);
  let tab = Tabs.mainTabFor(tenant.id, account && account.id);
  if (!tab) {
    Tabs.openTenant(tenant.id, { accountId: account && account.id });
    tab = Tabs.mainTabFor(tenant.id, account && account.id);
  }
  if (!tab) return null;
  MainWindow.send('ui:toast', { text: `Signing in to ${tenant.name} for PowerShell…` });
  await ReportRuns.waitForSignIn(tab, job);
  const ses = session.fromPartition(tab.partition);
  const opts = { ses, parent: State.win, tenantName: tenant.name, tenant: reportAuthority(tenant), loginHint: account.email, allowPasskeys: Tabs.signInFor(account).allowPasskeys, job, purpose: 'use PowerShell' };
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
  const tenant = State.vault.get(tenantId);
  const unclear = cannotIdentify(tenant, State.vault.list());
  if (unclear) throw Object.assign(new Error('PS_UNCLEAR'), { detail: unclear.replace('run the report again', 'try again') });
  const account = State.vault.account(tenantId, accountId || undefined);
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
    const tenant = State.vault.get(x.tenantId);
    const unclear = cannotIdentify(tenant, State.vault.list());
    if (unclear) throw Object.assign(new Error('PS_UNCLEAR'), { detail: `${tenant.name}: ${unclear.replace('run the report again', 'try again')}` });
    const account = State.vault.account(x.tenantId, x.accountId || undefined);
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
        si = await psSignIn(State.vault.get(t.tenantId), t.accountId, { exchange: need.services.includes('exchange'), graph: need.services.includes('graph'), scopes: need.scopes });
      } catch (e) {
        MainWindow.send('ui:toast', { kind: 'error', text: `${State.vault.get(t.tenantId).name}: TenantHop couldn't sign in for PowerShell (${e.detail || e.message}), so PowerShell will ask.` });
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
    ids = (pre.many || [pre.tenant]).map((t) => State.vault.activityStart(t.id, `${t.name} (PowerShell${task ? `: ${task.title}` : ''})`));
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
      if (code) MainWindow.send('ui:toast', { kind: 'error', text: `PowerShell didn't open (Windows said ${code}).` });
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
  child.on('error', () => MainWindow.send('ui:toast', { kind: 'error', text: "PowerShell didn't start." }));
  child.unref();
  // Signed in already: no password needed in PowerShell, so it isn't copied.
  if (opts.copyPassword && account.password && account.method !== 'passkey' && !signins.some((x) => x && (x.exo || x.graph))) Safety.copyTemporarily(account.password);
  // In the activity log: a moment until the window's log says more (read in by importPsLogs).
  try {
    for (const id of ids) State.vault.activityEnd(id);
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
  if (!State.vault.isUnlocked) return 0;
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
          if (mine.length && State.vault.activitySetLog(id, mine)) changed++;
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
  if (changed) MainWindow.send('ps:result', {});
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
  Tabs.openTenant(tenantId, { url: page.url, accountId });
  return { where: page.where, copied: page.copy && !!address };
}

function selectTabByNumber(n) {
  // Ctrl+1 is the "All tenants" tab, Ctrl+2 the first tenant tab... Ctrl+9 the last tab.
  const ids = [null, ...Tabs.tabs.keys()];
  Tabs.selectTab(n === 9 ? ids[ids.length - 1] : ids[n - 1] === undefined ? State.activeTabId : ids[n - 1]);
}

// Right-click menu for a tenant in the list.
// Menu actions report problems in the status bar instead of Electron's error box.
function safely(fn) {
  return () => {
    try {
      fn();
    } catch (e) {
      MainWindow.send('ui:toast', { kind: 'error', text: e && e.message === 'NOT_FOUND' ? 'That tenant no longer exists.' : `Something went wrong: ${e && e.message}` });
    }
  };
}

function showTenantMenu(id, x, y, count = 1) {
  const t = State.vault.get(id);
  const open = !!Tabs.mainTabFor(id);
  const act = (action) => () => MainWindow.send('ui:tenant-action', { id, action });
  const accounts = t.accounts || [];
  const many = accounts.length > 1;
  const accName = (a) => `${a.label || a.email || 'Account'}${a.label && a.email ? ` (${a.email})` : ''}`;
  const copyItem = (what, a) => ({
    label: many ? accName(a) : what === 'email' ? 'Copy email' : 'Copy password',
    enabled: what === 'email' ? !!a.email : !!a.password,
    click: safely(() => {
      Safety.copyTemporarily(what === 'email' ? a.email : a.password);
      MainWindow.send('ui:toast', { kind: 'info', text: what === 'email' ? 'Email copied.' : `Password copied. It will be cleared in ${Setup.CLIPBOARD_CLEAR_MS / 1000} seconds.` });
    }),
  });
  const items = [
    many
      ? {
          label: 'Sign in as',
          submenu: accounts.map((a) => ({ label: `${accName(a)}${Tabs.mainTabFor(id, a.id) ? '  (open)' : ''}`, click: safely(() => Tabs.openTenant(id, { accountId: a.id })) })),
        }
      : { label: open ? 'Switch to tab' : 'Sign in', click: safely(() => Tabs.openTenant(id)) },
    { label: 'Open in', submenu: portalLinks(Tabs.portalDomain(t)).map((p) => ({ label: p.label, click: safely(() => Tabs.openTenantAt(id, p.key)) })) },
    { label: 'Check mail domains', click: act('mailcheck') },
    ReportRuns.reportJobs.has(id)
      ? { label: 'Report running…', enabled: false }
      : { label: 'Run report', click: safely(() => ReportRuns.startReport(id)) },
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
  Menu.buildFromTemplate(items).popup({ window: State.win, x: Math.round(x), y: Math.round(y) });
}

Object.assign(module.exports, { findPowerShell, importPsLogs, openPowerShell, openUser, psScript, removeOldPsScripts, safely, selectTabByNumber, showTenantMenu });
