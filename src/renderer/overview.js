'use strict';
// TenantHop window: The Overview: Today, getting started, the keyboard shortcuts sheet and every tab of the Overview.
// The window's files share one set of names; index.html loads them in order (core.js first).

// ---- Today, at the top of the Overview: what needs doing now, across every tenant
function todayHtml(rows) {
  const now = Date.now();
  const urgent = rows.reduce((n, x) => n + ((x.s.urgent || []).length), 0);
  const renewSoon = rows.flatMap((x) => x.s.renewals || []).filter((l) => l.state || (l.at >= now - 864e5 && l.at <= now + 7 * 864e5)).length;
  const stale = rows.filter((x) => isStale(x.r));
  const never = state.tenants.filter((t) => !rows.some((x) => x.t.id === t.id));
  const toFix = rows.filter((x) => Array.isArray(x.s.baseline) && baseOf(x.t, x.s).some((b) => b.status === 'bad')).length;
  const coming = rows.reduce((n, x) => n + comingSoon(x.s, now).filter((c) => c.level !== 'ok').length, 0);
  const tiles = [
    urgent && { n: urgent, text: `change${urgent === 1 ? '' : 's'} to check today`, cls: 'bad', act: 'urgent' },
    toFix && { n: toFix, text: `tenant${toFix === 1 ? '' : 's'} with something to fix`, cls: 'bad', act: 'security' },
    coming && { n: coming, text: `thing${coming === 1 ? '' : 's'} coming up`, cls: 'warn', act: 'comingup' },
    renewSoon && { n: renewSoon, text: `renewal${renewSoon === 1 ? '' : 's'} or trial${renewSoon === 1 ? '' : 's'} this week`, cls: 'warn', act: 'renewals' },
    stale.length && { n: stale.length, text: `report${stale.length === 1 ? '' : 's'} over ${REPORT_OLD_DAYS} days old`, cls: '', act: 'stale', ids: stale.map((x) => x.t.id) },
    never.length && { n: never.length, text: `tenant${never.length === 1 ? '' : 's'} with no report`, cls: '', act: 'never', ids: never.map((t) => t.id) },
  ].filter(Boolean);
  if (!tiles.length) return state.tenants.length ? '<div class="today calm">Nothing needs doing today.</div>' : '';
  return `<div class="today">${tiles.map((x) => `<button class="tt ${x.cls}" data-today="${x.act}" ${x.ids ? `data-ids="${esc(x.ids.join(','))}"` : ''}><b>${x.n}</b><span>${esc(x.text)}</span></button>`).join('')}</div>`;
}

// ---- getting started, while TenantHop is new
function startSteps() {
  const withId = state.tenants.some((t) => t.tenantId);
  const reported = state.reports.some((r) => !r.unreadable);
  return [
    { done: state.tenants.length > 0, text: 'Add a tenant', hint: 'Or import them from Bitwarden or a CSV file.', act: 'add', btn: 'Add tenant' },
    { done: withId, text: 'Look up its tenant ID', hint: 'So reports are sure they read the right organisation.', act: 'lookup', btn: 'Look up IDs' },
    { done: reported, text: 'Run the first report', hint: 'Security checks, licences, renewals and more.', act: 'report', btn: 'Run a report' },
    { done: reported && seenOverview(), text: 'See every tenant on the Overview', hint: 'What to fix, across all of them.', act: 'overview', btn: 'Open Overview' },
  ];
}

function seenOverview() {
  try {
    return localStorage.getItem('tenanthop.seenOverview') === '1';
  } catch {
    return true;
  }
}

function startHidden() {
  try {
    return localStorage.getItem('tenanthop.startDone') === '1';
  } catch {
    return false;
  }
}

function drawStart() {
  const box = $('#start-box');
  if (!box) return;
  box.innerHTML = startChecklistHtml();
  wireStartChecklist(box);
}

function startChecklistHtml() {
  if (startHidden()) return '';
  const steps = startSteps();
  if (steps.every((x) => x.done)) return '';
  const next = steps.find((x) => !x.done);
  return `<div class="start-box"><div class="sb-h"><b>Getting started</b><span class="muted small">${steps.filter((x) => x.done).length} of ${steps.length} done</span><button class="link-btn" data-start-hide>Hide</button></div>
      <ol>${steps.map((x) => `<li class="${x.done ? 'done' : x === next ? 'next' : ''}"><span class="sb-t">${esc(x.text)}</span><span class="muted small">${esc(x.hint)}</span>${x === next ? `<button class="btn small primary" data-start="${x.act}">${esc(x.btn)}</button>` : ''}</li>`).join('')}</ol></div>`;
}

function wireStartChecklist(root) {
  const hide = $('[data-start-hide]', root);
  if (hide)
    hide.onclick = () => {
      try {
        localStorage.setItem('tenanthop.startDone', '1');
      } catch {
        /* ignore */
      }
      renderPage();
    };
  const b = $('[data-start]', root);
  if (!b) return;
  b.onclick = () => {
    const a = b.dataset.start;
    if (a === 'add') editTenant(null);
    else if (a === 'lookup') lookupMany(missingTenantIds().map((t) => t.id));
    else if (a === 'report') {
      const t = state.tenants.find((x) => accountsOf(x).some((y) => y.email));
      if (t) runReport(t.id);
      else toast('Add an admin account to a tenant first, with Edit.');
    } else if (a === 'overview') goPage('overview');
  };
}

// ---- keyboard shortcuts sheet (press ?)
function showShortcuts() {
  const rows = [
    ['Ctrl+K', 'Search tenants, people and commands'],
    ['Ctrl+N', 'Add a tenant'],
    ['Ctrl+F', 'Find on the page, or search the tenant list'],
    ['Ctrl+1 to 9', 'Go to a tab'],
    ['Ctrl+Tab', 'Next tab (Shift for the one before)'],
    ['Ctrl+W', 'Close the tab'],
    ['Ctrl+R or F5', 'Reload the tab'],
    ['Ctrl+ +, −, 0', 'Zoom in, out, back to 100%'],
    ['Alt+←', 'Back, in a tenant tab'],
    ['F11', 'Full screen'],
    ['↑ ↓, Enter', 'Move through the tenant list; Enter signs in'],
    ['Ctrl+click, Shift+click', 'Select several tenants'],
    ['?', 'This list'],
  ];
  const palette = [
    ['contoso', 'Find a tenant, then Enter to sign in'],
    ['contoso page', "The tenant's page"],
    ['contoso report', 'Run its report'],
    ['contoso ps', 'Its PowerShell jobs'],
    ['contoso exchange', 'Open it in an admin centre (entra, intune, teams, sharepoint…)'],
    ['jane smith', 'Find a person in the newest reports'],
  ];
  modal(
    `<div><h2>Keyboard shortcuts</h2>
        <table class="keys">${rows.map(([k, d]) => `<tr><td><kbd>${esc(k)}</kbd></td><td>${esc(d)}</td></tr>`).join('')}</table>
        <h3>In the search box (Ctrl+K)</h3>
        <table class="keys">${palette.map(([k, d]) => `<tr><td><kbd>${esc(k)}</kbd></td><td>${esc(d)}</td></tr>`).join('')}</table>
        <div class="modal-actions"><button type="button" class="btn primary" data-cancel>Close</button></div></div>`,
    () => {}
  );
}

// ---- overview: every tenant's newest report side by side

// Column names and groups for the baseline table (the full name is the column's tooltip).
const BASE_SHORT = {
  compromised: 'Compromised',
  alerts: 'Alerts',
  mfa: 'MFA',
  adminMfa: 'Admin MFA',
  legacy: 'Old sign-ins',
  admins: 'Global admins',
  adminsSeparate: 'Admin accounts',
  staleUsers: 'Unused accounts',
  staleGuests: 'Unused guests',
  appConsent: 'App approval',
  guestInvites: 'Guest invites',
  smtpAuth: 'SMTP AUTH',
  mail: 'SPF DKIM DMARC',
  dmarc: 'DMARC enforced',
  forwarding: 'Forwarding',
  audit: 'Mailbox audit',
  unifiedAudit: 'Audit log',
  licences: 'Blocked users',
  score: 'Secure Score',
};
const BASE_GROUP = { compromised: 'Threats', alerts: 'Threats', mfa: 'Sign-in', adminMfa: 'Sign-in', legacy: 'Sign-in', admins: 'Accounts', adminsSeparate: 'Accounts', staleUsers: 'Accounts', staleGuests: 'Accounts', appConsent: 'Accounts', guestInvites: 'Accounts', smtpAuth: 'Mail', mail: 'Mail', dmarc: 'Mail', forwarding: 'Mail', audit: 'Logging', unifiedAudit: 'Logging', licences: 'Other', score: 'Other' };
const BASE_WORD = { ok: 'Fine', warn: 'Could be better', bad: 'Needs fixing', unknown: 'Not known', accepted: 'Accepted' };
const OV_TABS = [
  ['security', 'Security'],
  ['licences', 'Licences'],
  ['changes', 'Changes'],
  ['money', 'Renewals and billing'],
  ['mailboxes', 'Mailboxes'],
];

// A tenant's checks, with the ones accepted for it marked as such.
function baseOf(t, s) {
  const acc = t.accepted || {};
  return (s.baseline || []).map((b) => (acc[b.id] && b.status !== 'ok' ? { ...b, was: b.status, status: 'accepted', note: acc[b.id].note } : b));
}

// Each tenant (still saved) with its newest report, plus the newest from 3+ weeks before it.
function overviewRows() {
  const seen = new Map();
  for (const r of state.reports) {
    if (r.unreadable) continue;
    if (!seen.has(r.tenantId)) seen.set(r.tenantId, { r, prev: null });
    else {
      const x = seen.get(r.tenantId);
      if (!x.prev && r.createdAt <= x.r.createdAt - 21 * 864e5 && r.summary && Array.isArray(r.summary.baseline)) x.prev = r;
    }
  }
  const rows = [];
  for (const [id, x] of seen) {
    const t = tenantById(id);
    if (t) rows.push({ t, r: x.r, prev: x.prev, s: x.r.summary || {} });
  }
  return rows.sort((a, b) => a.t.name.localeCompare(b.t.name));
}

// Left out of the unused-licence totals (still shown): your choice wins, otherwise free
// licences and nonprofit grants are.
const NONPROFIT = /non[\s_-]?profit|\bNPO\b|_NPO|donation|\bgrant\b|_GRANT|charit/i;
function licenceLeftOut(l) {
  const choice = ((state.app && state.app.licenceLeaveOut) || {})[l.name];
  if (choice === true || choice === false) return choice;
  return looksFree(l) || !!l.nonprofit || NONPROFIT.test(l.name || '');
}
// Free by name or seat count too, for reports made before a licence was known to be free.
const FREE_NAME = /\bfree\b|viral|trial|adhoc|exploratory|\bdeveloper\b|rightsmanagement|rmsbasic|windows store|business center/i;
const looksFree = (l) => !!l.free || FREE_NAME.test(l.name || '') || Number(l.total) >= 10000;
const licenceKind = (l) => (looksFree(l) ? 'Free' : l.nonprofit || NONPROFIT.test(l.name || '') ? 'Nonprofit' : 'Not counted');

// What each licence costs a month (yearly prices divided by 12).
function monthlyPrices() {
  const p = (state.app && state.app.licencePrices) || {};
  const per = (state.app && state.app.licencePeriods) || {};
  const out = {};
  for (const [k, v] of Object.entries(p)) out[k] = per[k] === 'year' ? v / 12 : v;
  return out;
}

function money(n) {
  const cur = (state.app && state.app.currency) || '£';
  return `${cur}${Number(n).toLocaleString('en-GB', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
}

function ovTab() {
  if (!state.overviewTab) {
    try {
      state.overviewTab = localStorage.getItem('tenanthop.ovtab') || 'security';
    } catch {
      state.overviewTab = 'security';
    }
  }
  // Renewals, Billing and Coming up were separate tabs before 2.6.0.
  if (['renewals', 'billing', 'comingup'].includes(state.overviewTab)) state.overviewTab = 'money';
  return OV_TABS.some(([k]) => k === state.overviewTab) ? state.overviewTab : 'security';
}

function renderOverview(el) {
  if (!el) return;
  const rows = overviewRows();
  const withBase = rows.filter((x) => Array.isArray(x.s.baseline));
  for (const x of withBase) x.base = baseOf(x.t, x.s);
  const prices = monthlyPrices();

  // Licences with something to act on, with their cost where a price is set.
  const lic = [];
  // Free and nonprofit licences are listed, but not added up.
  for (const x of rows)
    for (const l of x.s.licenceUse || []) {
      if (!(l.spare > 0 || l.blocked > 0)) continue;
      const counted = !licenceLeftOut(l);
      lic.push({ ...l, t: x.t, r: x.r, counted, cost: counted ? (l.spare + l.blocked) * (prices[l.name] || 0) : 0 });
    }
  lic.sort((a, b) => a.t.name.localeCompare(b.t.name) || Number(b.counted) - Number(a.counted) || a.name.localeCompare(b.name));
  const waste = lic.reduce((n, l) => n + l.cost, 0);
  const paidCount = lic.filter((l) => l.counted).length;
  const urgent = rows.flatMap((x) => (x.s.urgent || []).map((u) => ({ text: u, t: x.t, r: x.r })));
  const changed = rows.filter((x) => Array.isArray(x.s.changeGroups) && x.s.changeGroups.length);
  const now = Date.now();
  const renew = rows.flatMap((x) => (x.s.renewals || []).map((l) => ({ ...l, t: x.t, billing: x.s.billing }))).filter((l) => l.at <= now + 120 * 864e5).sort((a, b) => a.at - b.at);
  const full = rows.flatMap((x) => (x.s.mailboxFull || []).map((m) => ({ ...m, t: x.t, r: x.r }))).sort((a, b) => b.pct - a.pct);
  const toFix = withBase.reduce((n, x) => n + x.base.filter((b) => b.status === 'bad').length, 0);
  const counts = { security: toFix, licences: paidCount ? (waste ? money(waste) : paidCount) : 0, changes: changed.length, money: renew.filter((l) => l.at >= startOfToday() && l.at <= now + 30 * 864e5).length + rows.reduce((n, x) => n + comingSoon(x.s, now).filter((c) => c.level !== 'ok').length, 0), mailboxes: full.length };
  const tab = ovTab();
  if (rows.length && !seenOverview()) {
    try {
      localStorage.setItem('tenanthop.seenOverview', '1');
    } catch {
      /* ignore */
    }
  }

  el.innerHTML = `
      <div class="doc">
        <div class="doc-head">
          <div class="dt"><h2>Overview</h2><p class="muted">Every tenant side by side, from its newest report.</p></div>
          <div class="row"><button class="btn" data-ov-csv ${rows.length ? '' : 'disabled'} title="Save this tab as a spreadsheet (CSV, opens in Excel)">Export to Excel…</button><button class="btn" data-ov-pdf ${withBase.length ? '' : 'disabled'} title="Everything on this tab, with what needs changing for each client, as a PDF for your own team (not for clients)">Save as PDF…</button><button class="btn" data-ov-monthly ${withBase.length ? '' : 'disabled'} title="A summary PDF for each client: what changed this month, licences and costs, what's coming up and what they need to decide">Monthly summaries…</button><button class="btn" data-run-many>Run reports…</button></div>
        </div>
        ${startChecklistHtml()}
        ${todayHtml(rows)}
        <div id="weekly"></div>
        ${monthlyBanner(rows)}
        ${
        urgent.length
          ? `<div class="urgent-box" id="ov-urgent"><div class="ub-h">${icon('alert')}<b>Look at ${urgent.length === 1 ? 'this' : 'these'} today</b><span class="muted small">Often a sign that someone else got into an account. Check ${urgent.length === 1 ? 'it was' : 'they were'} meant to happen.</span></div>
                <ul>${urgent.map((u) => `<li><button class="link-btn nm" data-ov-page="${esc(u.t.id)}">${markEl(u.t.name)}${esc(u.t.name)}</button><span>${esc(u.text)}</span><button class="link-btn" data-ropen="${esc(u.r.id)}" data-part="changes">Open report</button></li>`).join('')}</ul></div>`
          : ''
      }
        <div class="ov-tabs" role="tablist">${OV_TABS.map(([k, label]) => `<button role="tab" data-ov-tab="${k}" class="${tab === k ? 'on' : ''}" aria-selected="${tab === k}">${label}${counts[k] ? `<span class="ct${k === 'security' ? ' bad' : ''}">${esc(String(counts[k]))}</span>` : ''}</button>`).join('')}</div>
        <div class="ov-body">${
        tab === 'security' ? ovSecurity(withBase, rows) : tab === 'licences' ? ovLicences(lic, waste, rows) : tab === 'changes' ? ovChanges(changed) : tab === 'money' ? ovMoney(renew, rows) : ovMailboxes(full, rows)
      }</div>
      </div>`;
  paint(el);
  paintMeters(el);
  wireReportButtons(el);
  drawWeekly();
  wireStartChecklist(el);
  $$('[data-today]', el).forEach(
    (b) =>
      (b.onclick = () => {
        const a = b.dataset.today;
        if (a === 'urgent') return $('#ov-urgent', el) && $('#ov-urgent', el).scrollIntoView({ behavior: 'smooth', block: 'center' });
        if (a === 'stale' || a === 'never') {
          const list = b.dataset.ids.split(',');
          return runManyDialog({
            only: list,
            title: a === 'never' ? 'Tenants with no report' : `Reports over ${REPORT_OLD_DAYS} days old`,
            lead: a === 'never' ? `${list.length === 1 ? 'This tenant has' : `These ${list.length} tenants have`} no report yet. Tick the ones to run.` : `${list.length === 1 ? "This tenant's newest report is" : `These ${list.length} tenants' newest reports are`} over ${REPORT_OLD_DAYS} days old. Tick the ones to run again.`,
          });
        }
        const section = a === 'comingup' || a === 'renewals' ? a : null;
        state.overviewTab = section ? 'money' : a;
        if (a === 'security') state.overviewProblems = true;
        renderOverview(el);
        const sec = section && $(`#ov-${section}`, el);
        if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
      })
  );
  $$('[data-ov-page]', el).forEach((b) => (b.onclick = () => openTenantPage(b.dataset.ovPage)));
  $('[data-run-many]', el).onclick = () => runManyDialog();
  $('[data-ov-monthly]', el).onclick = () => makeMonthly(el);
  $$('[data-monthly-make]', el).forEach((b) => (b.onclick = () => makeMonthly(el)));
  $$('[data-monthly-skip]', el).forEach(
    (b) =>
      (b.onclick = () => {
        try {
          localStorage.setItem('tenanthop.monthlySkip', monthNow());
        } catch {
          /* ignore */
        }
        renderOverview(el);
      })
  );
  $$('[data-ov-tab]', el).forEach(
    (b) =>
      (b.onclick = () => {
        state.overviewTab = b.dataset.ovTab;
        try {
          localStorage.setItem('tenanthop.ovtab', state.overviewTab);
        } catch {
          /* ignore */
        }
        renderOverview(el);
      })
  );
  $('[data-ov-csv]', el).onclick = async () => {
    const kind = tab === 'money' ? await pickMoneyCsv() : tab;
    if (!kind) return;
    try {
      if (await call('reports:overviewCsv', kind)) toast('Exported. It opens in Excel.');
    } catch (ex) {
      showError(ex);
    }
  };
  $('[data-ov-pdf]', el).onclick = async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    b.textContent = 'Saving…';
    try {
      if (await call('reports:overviewPdf')) toast('Overview saved.');
    } catch (ex) {
      showError(ex);
    } finally {
      b.disabled = false;
      b.textContent = 'Save as PDF…';
    }
  };
  const onlyBox = $('[data-only]', el);
  if (onlyBox) onlyBox.onchange = () => ((state.overviewProblems = onlyBox.checked), renderOverview(el));
  const runMissing = $('[data-run-missing]', el);
  if (runMissing) runMissing.onclick = () => runReportsFor(runMissing.dataset.runMissing.split(','));
  $$('[data-prices]', el).forEach((b) => (b.onclick = () => licencePrices(rows)));
  $$('[data-ov-tenant]', el).forEach((b) => (b.onclick = () => openTenantPage(b.dataset.ovTenant)));
  $$('[data-ov-cell]', el).forEach(
    (b) =>
      (b.onclick = () => {
        const [rid, cid] = b.dataset.ovCell.split('|');
        const x = withBase.find((y) => y.r.id === rid);
        if (x) baselineDetail(x, cid, withBase);
      })
  );
}

function ovSecurity(withBase, rows) {
  const noBase = state.tenants.filter((t) => !withBase.some((x) => x.t.id === t.id));
  if (!withBase.length) {
    return `<p class="empty">No reports with security checks yet.</p>${noBase.length ? `<p><button class="btn primary" data-run-missing="${esc(noBase.map((t) => t.id).join(','))}">Run ${plural(noBase.length, 'report')}</button></p>` : ''}`;
  }
  const ids = Object.keys(BASE_SHORT).filter((id) => withBase.some((x) => x.base.some((b) => b.id === id)));
  const label = (id) => (withBase.map((x) => x.base.find((b) => b.id === id)).find(Boolean) || {}).label || id;
  const groups = [];
  for (const id of ids) {
    const g = BASE_GROUP[id] || 'Other';
    if (groups.length && groups[groups.length - 1][0] === g) groups[groups.length - 1][1]++;
    else groups.push([g, 1]);
  }
  const only = !!state.overviewProblems;
  const shown = only ? withBase.filter((x) => x.base.some((c) => c.status === 'bad' || c.status === 'warn')) : withBase;
  const bad = withBase.filter((x) => x.base.some((c) => c.status === 'bad')).length;
  const fixable = withBase.reduce((n, x) => n + x.base.filter((b) => (b.status === 'bad' || b.status === 'warn') && b.fix).length, 0);
  // Progress against reports from 3+ weeks before.
  let fixed = 0;
  let added = 0;
  for (const x of withBase) {
    if (!x.prev) continue;
    const was = new Set(baseOf(x.t, x.prev.summary).filter((b) => b.status === 'bad' || b.status === 'warn').map((b) => b.id));
    const now = new Set(x.base.filter((b) => b.status === 'bad' || b.status === 'warn').map((b) => b.id));
    for (const id of was) if (!now.has(id) && ids.includes(id)) fixed++;
    for (const id of now) if (!was.has(id)) added++;
  }
  const firstOf = new Set(groups.reduce((acc, [, n]) => (acc.push((acc.length ? acc[acc.length - 1] : 0) + n), acc), []).slice(0, -1).map((n) => ids[n]));
  return `
      <div class="ov-sum">
        <div><b>${withBase.length}</b><span>tenant${withBase.length === 1 ? '' : 's'} checked</span></div>
        <div class="${bad ? 'bad' : ''}"><b>${bad}</b><span>with something to fix</span></div>
        <div><b>${fixable}</b><span>can be fixed from here</span></div>
        ${withBase.some((x) => x.prev) ? `<div class="${fixed ? 'good' : ''}"><b>${fixed}</b><span>fixed since 3+ weeks ago${added ? `, ${added} new` : ''}</span></div>` : ''}
        <label class="check flat small"><input type="checkbox" data-only ${only ? 'checked' : ''} /><span>Only tenants with something to look at</span></label>
      </div>
      ${
      shown.length
        ? `<div class="base-wrap"><table class="base"><thead>
              <tr class="bg"><th class="bt"></th>${groups.map(([g, n]) => `<th colspan="${n}" class="gs">${esc(g)}</th>`).join('')}<th class="br"></th></tr>
              <tr><th class="bt">Tenant</th>${ids.map((id) => `<th title="${esc(label(id))}${whyOf(id) ? `: ${esc(whyOf(id))}` : ''}" class="${firstOf.has(id) ? 'gs' : ''}"><span>${esc(BASE_SHORT[id])}</span></th>`).join('')}<th class="br">Report</th></tr></thead><tbody>${shown
              .map(
                (x) => `<tr class="${isStale(x.r) ? 'stale' : ''}"><td class="bt"><button class="link-btn nm" data-ov-tenant="${esc(x.t.id)}" title="Open ${esc(x.t.name)}'s page">${markEl(x.t.name)}${esc(x.t.name)}</button></td>${ids
                  .map((id) => {
                    if (!x.base.some((b) => b.id === id)) return `<td class="${firstOf.has(id) ? 'gs' : ''}" title="${esc(`${label(id)}: not checked for this tenant. Its licences don't include what the check needs, or its newest report is from before this check was added`)}"></td>`;
                    const v = x.base.find((b) => b.id === id) || { status: 'unknown', detail: '', label: label(id) };
                    const tip = `${v.status === 'accepted' ? `${v.label}: accepted. ${v.note || ''}` : `${v.label}: ${BASE_WORD[v.status] || ''}.${v.detail ? `\nFound: ${v.detail}` : ''}`}${whyOf(id) ? `\n\nWhy it matters: ${whyOf(id)}` : ''}\n\nClick for details${v.fix && v.status !== 'accepted' && v.status !== 'ok' ? ' and how to fix it' : ''}.`;
                    return `<td class="${firstOf.has(id) ? 'gs' : ''}"><button class="bdot ${esc(v.status)}${v.fix && v.status !== 'accepted' && v.status !== 'ok' ? ' fixable' : ''}" data-ov-cell="${esc(x.r.id)}|${esc(id)}" title="${esc(tip)}" aria-label="${esc(`${v.label}: ${BASE_WORD[v.status] || ''}`)}"></button></td>`;
                  })
                  .join('')}<td class="br">${isStale(x.r) ? `<button class="link-btn warn-text" data-run-report="${esc(x.t.id)}" title="The newest report is ${daysSince(x.r.createdAt)} days old. Click to run it again.">${daysSince(x.r.createdAt)} days old</button>` : `<button class="link-btn" data-ropen="${esc(x.r.id)}">${esc(fmtWhen(x.r.createdAt))}</button>`}</td></tr>`
              )
              .join('')}</tbody></table></div>
            <p class="legend"><span><i class="bdot ok"></i>Fine</span><span><i class="bdot warn"></i>Could be better</span><span><i class="bdot bad"></i>Needs fixing</span><span><i class="bdot accepted"></i>Accepted</span><span><i class="bdot unknown"></i>Not known</span><span><i class="bdot bad fixable"></i>Can be fixed from here</span><span>Click a result for the details.</span></p>`
        : '<p class="muted">Nothing to look at in any tenant.</p>'
    }
      ${
      noBase.length
        ? `<p class="muted small ov-missing">${noBase.length === state.tenants.length ? 'No tenant has a report with security checks yet' : `${noBase.length} tenant${noBase.length === 1 ? " doesn't" : "s don't"} have a report with security checks yet`}${noBase.length <= 6 ? `: ${noBase.map((t) => esc(t.name)).join(', ')}` : ''}. <button class="link-btn" data-run-missing="${esc(noBase.map((t) => t.id).join(','))}">Run ${noBase.length === 1 ? 'it' : `${noBase.length} reports`}</button></p>`
        : ''
    }`;
}

function ovLicences(lic, waste, rows) {
  const paid = lic.filter((l) => l.counted);
  const spare = paid.reduce((n, l) => n + l.spare, 0);
  const blocked = paid.reduce((n, l) => n + l.blocked, 0);
  const anyPrice = paid.some((l) => l.cost);
  const outNote = lic.length > paid.length ? `<p class="hint">Free and nonprofit licences are listed, greyed out, but not added up. <button class="link-btn" data-prices>Choose which count</button></p>` : '';
  if (!lic.length) return `<p class="muted">${rows.some((x) => x.s.licenceUse) ? 'Every licence is assigned, and none are on blocked users.' : 'No licence details yet. Run the reports again to see them.'}</p>`;
  return `
      <div class="ov-sum">
        <div><b>${spare}</b><span>paid licence${spare === 1 ? '' : 's'} not assigned</span></div>
        <div><b>${blocked}</b><span>on blocked users</span></div>
        ${anyPrice ? `<div class="bad"><b>${esc(money(waste))}</b><span>a month, ${esc(money(waste * 12))} a year</span></div>` : ''}
        <button class="btn small" data-prices>${anyPrice ? 'Licence prices…' : 'Add licence prices…'}</button>
      </div>
      ${anyPrice ? '' : '<p class="hint">Add what each licence costs you a month to see the money spent on licences nobody uses.</p>'}
      ${outNote}
      <table class="list"><colgroup><col class="c-name" /><col /><col class="c-num" /><col class="c-num" /><col class="c-num" /><col class="c-num" /><col class="c-num" /></colgroup>
        <thead><tr><th>Tenant</th><th>Licence</th><th class="num">Owned</th><th class="num">In use</th><th class="num">Not assigned</th><th class="num">On blocked users</th><th class="num">A month</th></tr></thead><tbody>${lic
        .map(
          (l) => `<tr class="${l.counted ? '' : 'uncounted'}"><td><span class="nm">${markEl(l.t.name)}${esc(l.t.name)}</span></td><td>${esc(l.name)}${l.counted ? '' : ` <span class="hb">${esc(licenceKind(l))}</span>`}</td><td class="num">${l.total}</td><td class="num">${l.used}</td>
              <td class="num">${l.spare ? (l.counted ? `<span class="warn-text">${l.spare}</span>` : l.spare) : ''}</td><td class="num">${l.blocked ? `<button class="link-btn${l.counted ? ' warn-text' : ''}" data-ropen="${esc(l.r.id)}" data-part="licences">${l.blocked}</button>` : ''}</td>
              <td class="num">${l.cost ? esc(money(l.cost)) : '<span class="muted">—</span>'}</td></tr>`
        )
        .join('')}</tbody></table>`;
}

function ovChanges(changed) {
  if (!changed.length) return '<p class="muted">Nothing changed, or there is only one report of each tenant so far.</p>';
  return `<div class="ov-changes">${changed
    .map(
      (x) => `<div class="ovc"><div class="ovc-h"><span class="nm">${markEl(x.t.name)}${esc(x.t.name)}</span><span class="muted small">${esc(shortDate(x.s.changesSince))} to ${esc(shortDate(x.r.createdAt))}</span><button class="link-btn" data-ropen="${esc(x.r.id)}" data-part="changes">Open</button></div>
          ${x.s.changeGroups
          .map((g) => `<details><summary><b>${esc(g.title)}</b> <span class="muted">${g.n}</span></summary><ul>${g.items.map((i) => `<li>${esc(i)}</li>`).join('')}${g.n > g.items.length ? `<li class="muted">and ${g.n - g.items.length} more in the report</li>` : ''}</ul></details>`)
          .join('')}</div>`
    )
    .join('')}</div>`;
}

// What happens on a renewal row's date, as a badge. Auto-renew comes from Microsoft's billing
// where it could be read; without it, Microsoft's date is the same whether it renews or ends.
function renewBadge(l, days) {
  if (l.state === 'expired') return '<span class="hb bad" title="This subscription has expired. The date is Microsoft\'s next step for it: first it\'s turned off, later it\'s deleted.">Expired</span>';
  if (l.state === 'lapsing') return '<span class="hb warn" title="It wasn\'t renewed. It still works until this date (Microsoft\'s grace period), then it\'s turned off unless someone pays for it.">Not renewed</span>';
  if (days < 0) {
    // Date has passed (shown under "Past renewals").
    if (l.trial) return '<span class="hb">Trial ended</span>';
    if (l.autoRenew === false) return '<span class="hb">Ended</span>';
    if (l.autoRenew === true) return '<span class="hb">Renewed</span>';
    return '<span class="hb" title="Microsoft\'s billing didn\'t say whether auto-renew was on, so this either renewed or ended. The next report shows which.">Renewed or ended</span>';
  }
  if (l.trial) return '<span class="hb warn" title="A free trial. It ends on this date unless it\'s bought.">Trial ends</span>';
  if (l.autoRenew === false) return '<span class="hb warn" title="Auto-renew is off, so it ends on this date unless it\'s turned back on.">Ends</span>';
  if (days > 30) return '';
  if (l.autoRenew === true) return '<span class="hb info" title="Auto-renew is on, so it renews on this date and is charged for another term.">Renews</span>';
  return '<span class="hb info" title="Microsoft\'s billing didn\'t say whether auto-renew is on (bought through a supplier, an older billing account, or the admin has no billing role).">Renews or ends</span>';
}

// The tenant page's Billing section: who's billed, the card, and anything set not to renew.
function billingSection(b) {
  if (!b) return '<p class="muted small">This report was made before TenantHop read billing. Run a new report to see who pays, the card on file and auto-renew.</p>';
  const ps = b.read ? b.profiles || [] : [];
  if (!ps.length) return `<p class="muted small">${esc(b.why || "Billing couldn't be read for this tenant.")}</p>`;
  const off = b.autoRenewOff || [];
  return `<dl class="tp-bill">${ps
    .map(
      (p) => `<dt>Billed to</dt><dd>${esc(p.billTo || p.name)}${p.email ? ` <span class="muted small">${esc(p.email)}</span>` : ''}</dd>
          <dt>Pays with</dt><dd>${
          (p.cards || []).length
            ? p.cards.map((c) => `${esc(c.brand || (/card/i.test(c.kind) ? 'Card' : c.kind || 'Payment method'))}${c.last4 ? ` ending <b>${esc(c.last4)}</b>` : ''}${c.expires ? ` <span class="muted small">expires ${esc(c.expires)}</span>` : ''}`).join('<br>')
            : `<span class="muted small">${esc(p.cardsWhy || 'No card saved (pays by invoice or bank transfer)')}</span>`
        }</dd>`
    )
    .join('')}
      <dt>Auto-renew</dt><dd>${
      off.length
        ? `<ul class="tp-mini">${off.map((o) => `<li><span>${esc(o.name)}${o.seats ? ` <span class="muted small">${plural(o.seats, 'seat')}</span>` : ''}</span><span class="warn-text">Off, ends ${esc(shortDate(o.at))}</span></li>`).join('')}</ul>`
        : `<span class="muted small">On for ${b.active ? `all ${plural(b.active, 'subscription')}` : 'everything'}</span>`
    }</dd></dl>`;
}


// Who's billed for a renewal row, and their cards (type and last 4 digits).
function payerOf(l) {
  const b = l.billing;
  const p = l.billedTo && b && Array.isArray(b.profiles) ? b.profiles.find((y) => y.name === l.billedTo) : null;
  if (!p) return null;
  return { to: p.billTo || p.name, cards: (p.cards || []).filter((c) => c.last4).map((c) => `${c.brand || 'Card'} ending ${c.last4}`).join(', ') };
}

// Midnight at the start of today: a renewal dated before this has already happened.
const startOfToday = () => new Date().setHours(0, 0, 0, 0);

function ovRenewals(renew) {
  const now = Date.now();
  const today = startOfToday();
  const upcoming = renew.filter((l) => l.at >= today);
  // Past renewals: the last 3 months, newest first, folded away under the upcoming ones.
  const past = renew.filter((l) => l.at < today && l.at >= now - 90 * 864e5).reverse();
  if (!upcoming.length && !past.length) return '<p class="muted">Nothing renews, ends or lapses in the next 4 months.</p>';
  const anyPayer = [...upcoming, ...past].some((l) => payerOf(l));
  const table = (list) => `<table class="list"><colgroup><col class="c-date" /><col class="c-name" /><col /><col class="c-num" />${anyPayer ? '<col />' : ''}<col /></colgroup>
      <thead><tr><th>Date</th><th>Tenant</th><th>Licence</th><th class="num">Seats</th>${anyPayer ? '<th>Billed to</th>' : ''}<th></th></tr></thead><tbody>${list.map(row).join('')}</tbody></table>`;
  return `<p class="hint">Paid licences and trials that renew or end in the next 4 months, from each tenant's newest report. A licence bought more than once has a line for each purchase. <b>Renews</b> and <b>Ends</b> mean auto-renew is on or off. <b>Renews or ends</b> means billing couldn't be read for that tenant: check in the admin centre or with the supplier.</p>
      ${upcoming.length ? table(upcoming) : '<p class="muted">Nothing renews or ends in the next 4 months.</p>'}
      ${past.length ? `<details class="past-renew"><summary>Past renewals, last 3 months <span class="muted">(${past.length})</span></summary>${table(past)}</details>` : ''}`;

  function row(l) {
    const days = Math.round((l.at - now) / 864e5);
    const ago = days < 0 ? `${-days} day${days === -1 ? '' : 's'} ago` : days === 0 ? 'today' : `in ${plural(days, 'day')}`;
    const when = l.state === 'expired' && days >= 0 ? `removed ${ago}` : ago;
    const p = anyPayer ? payerOf(l) : null;
    return `<tr><td>${esc(shortDate(l.at))} <span class="muted small">${esc(when)}</span></td><td><span class="nm">${markEl(l.t.name)}${esc(l.t.name)}</span></td><td>${esc(l.name)}</td><td class="num">${l.total || ''}</td>${anyPayer ? `<td>${p ? `${esc(p.to)}${p.cards ? ` <span class="muted small">${esc(p.cards)}</span>` : ''}` : '<span class="muted small">Not known</span>'}</td>` : ''}<td>${renewBadge(l, days)}</td></tr>`;
  }
}

// Renewals, billing and what's coming up, in one tab: what needs doing first, then the dates, then who pays.
function ovMoney(renew, rows) {
  return `<section class="ov-sec" id="ov-comingup"><h3>Coming up</h3>${ovComingUp(rows)}</section>
      <section class="ov-sec" id="ov-renewals"><h3>Renewals</h3>${ovRenewals(renew)}</section>
      <section class="ov-sec" id="ov-billing"><h3>Billing</h3>${ovBilling(rows)}</section>`;
}

// Which list to export from the Renewals and billing tab.
function pickMoneyCsv() {
  return modal(
    `<form autocomplete="off"><h2>Export to Excel</h2><p class="muted">Which list?</p>
        <div class="modal-actions"><button type="button" class="btn" data-cancel>Cancel</button><button type="button" class="btn" data-k="comingup">Coming up</button><button type="button" class="btn" data-k="billing">Billing</button><button type="button" class="btn primary" data-k="renewals">Renewals</button></div></form>`,
    (root, close) => {
      $$('[data-k]', root).forEach((b) => (b.onclick = () => close(b.dataset.k)));
    }
  );
}

// A short reason billing couldn't be read, with the full one on hover.
function billingWhyShort(why) {
  const w = String(why || '');
  if (/supplier/i.test(w)) return 'Bought through a supplier';
  if (/billing account role|can't see billing/i.test(w)) return 'Admin has no billing role';
  if (/older kind/i.test(w)) return 'Older billing account';
  if (/sign in again/i.test(w)) return 'Needed you to sign in again';
  return 'Not read';
}

const cardsText = (p) => (p.cards || []).filter((c) => c.last4).map((c) => `${c.brand || 'Card'} ending ${c.last4}`).join(', ');

// Every tenant: who it's billed to, the card on file, and subscriptions with auto-renew off.
function ovBilling(rows) {
  if (!rows.length) return '<p class="muted">No reports yet.</p>';
  const list = [...rows].sort((a, b) => a.t.name.localeCompare(b.t.name));
  const old = list.filter((x) => !x.s.billing).length;
  return `<p class="hint">Who each tenant is billed to, the card on file (last 4 digits) and any subscription set not to renew, from each tenant's newest report. Microsoft only shares billing when the tenant buys direct from Microsoft and the admin account has a billing role.${old ? ` ${old === 1 ? "1 tenant's newest report is" : `${old} tenants' newest reports are`} from before billing was read. Run a new report to see it.` : ''}</p>
      <table class="list"><colgroup><col class="c-name" /><col /><col /><col /><col /></colgroup>
      <thead><tr><th>Tenant</th><th>Billed to</th><th>Pays with</th><th>Auto-renew off</th><th></th></tr></thead><tbody>${list
      .map((x) => {
        const b = x.s.billing;
        const name = `<td><span class="nm">${markEl(x.t.name)}${esc(x.t.name)}</span></td>`;
        const open = `<td><button class="link-btn" data-ropen="${esc(x.r.id)}" data-part="billing">Open</button></td>`;
        if (!b) return `<tr>${name}<td colspan="3"><span class="muted small">Run a new report to read billing</span></td>${open}</tr>`;
        const ps = b.read ? b.profiles || [] : [];
        if (!ps.length) return `<tr>${name}<td colspan="3"><span class="muted small" title="${esc(b.why || '')}">${esc(billingWhyShort(b.why))}</span></td>${open}</tr>`;
        const off = b.autoRenewOff || [];
        return `<tr>${name}<td>${ps.map((p) => `${esc(p.billTo || p.name)}${p.email ? ` <span class="muted small">${esc(p.email)}</span>` : ''}`).join('<br>')}</td>
            <td>${ps.map((p) => (cardsText(p) ? esc(cardsText(p)) : '<span class="muted small">No card saved</span>')).join('<br>')}</td>
            <td>${off.length ? off.map((o) => `<span class="warn-text">${esc(o.name)}</span> <span class="muted small">ends ${esc(shortDate(o.at))}</span>`).join('<br>') : `<span class="muted small">None${b.active ? `, ${b.active} renew by themselves` : ''}</span>`}</td>${open}</tr>`;
      })
      .join('')}</tbody></table>`;
}

function ovMailboxes(full, rows) {
  if (!full.length) return `<p class="muted">${rows.some((x) => x.s.mailboxFull) ? 'No mailbox is 80% full or more.' : 'No mailbox sizes yet. Run the reports again to see them.'}</p>`;
  const gb = (b) => `${(b / 1024 ** 3).toFixed(1)} GB`;
  return `<p class="hint">Mailboxes 80% full or more. A full mailbox stops receiving mail. An archive, or Exchange Online Plan 2 (100 GB), gives more room.</p>
      <table class="list"><colgroup><col class="c-name" /><col /><col class="c-num" /><col class="c-date" /></colgroup>
      <thead><tr><th>Tenant</th><th>Mailbox</th><th class="num">Size</th><th>Full</th></tr></thead><tbody>${full
      .map(
        (m) => `<tr><td><span class="nm">${markEl(m.t.name)}${esc(m.t.name)}</span></td><td>${esc(m.name)} <span class="muted small">${esc(m.address)}</span></td><td class="num">${gb(m.size)} of ${gb(m.quota)}</td>
            <td><span class="fill ${m.pct >= 95 ? 'bad' : 'warn'}"><i data-pct="${Math.min(100, Number(m.pct) || 0)}"></i></span> ${m.pct}%</td></tr>`
      )
      .join('')}</tbody></table>`;
}

// What each licence costs a month, for the money spent on unused ones.
async function licencePrices(rows) {
  const all = rows.flatMap((x) => x.s.licenceUse || []);
  const names = [...new Set(all.map((l) => l.name))].sort((a, b) => a.localeCompare(b));
  if (!names.length) return;
  const sample = (n) => all.find((l) => l.name === n);
  const auto = (n) => looksFree(sample(n)) || !!sample(n).nonprofit || NONPROFIT.test(n);
  const prices = { ...((state.app && state.app.licencePrices) || {}) };
  const periods = { ...((state.app && state.app.licencePeriods) || {}) };
  const cur = (state.app && state.app.currency) || '£';
  const done = await modal(
    `<form autocomplete="off" novalidate><h2>Licence prices</h2>
        <p class="muted">What each licence costs you per user, a month (or a year, for annual subscriptions paid up front). It's used to add up what unused licences cost. Leave a price blank to skip it. Untick <b>Count</b> to keep a licence listed but out of the totals. Free and nonprofit licences start unticked; tick one if you pay for it.</p>
        <label class="check flat">Currency <select name="currency" class="autow">${['£', '€', '$'].map((c) => `<option ${c === cur ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
        <div class="price-list">${names
        .map(
          (n) => `<div class="price-row"><span>${esc(n)}${auto(n) ? ` <span class="muted small">${esc(licenceKind(sample(n)).toLowerCase())}</span>` : ''}</span><span class="pi"><label class="check flat small"><input type="checkbox" name="count" data-name="${esc(n)}" ${licenceLeftOut(sample(n)) ? '' : 'checked'} /><span>Count</span></label><span class="cur">${esc(cur)}</span><input name="p" data-name="${esc(n)}" inputmode="decimal" aria-label="${esc(n)} price" value="${prices[n] != null ? esc(String(prices[n])) : ''}" placeholder="0.00" /><select name="per" data-name="${esc(n)}" class="autow" aria-label="${esc(n)} billed"><option value="month">a month</option><option value="year" ${periods[n] === 'year' ? 'selected' : ''}>a year</option></select></span></div>`
        )
        .join('')}</div>
        <p class="error" data-err></p>
        <div class="modal-actions"><button type="button" class="btn" data-cancel>Cancel</button><button class="btn primary">Save prices</button></div></form>`,
    (root, close) => {
      const sel = $('[name=currency]', root);
      sel.onchange = () => $$('.cur', root).forEach((c) => (c.textContent = sel.value));
      $('form', root).onsubmit = async (e) => {
        e.preventDefault();
        const err = $('[data-err]', root);
        const list = $$('[name=p]', root).map((i) => [i.dataset.name, i.value.trim().replace(/^[£€$]/, '').replace(/,/g, '')]);
        const perOf = (n) => $$('[name=per]', root).find((x) => x.dataset.name === n).value;
        const bad = list.find(([, v]) => v && !(Number(v) >= 0));
        if (bad) return (err.textContent = `${bad[0]}: type a number, e.g. 18.10`);
        try {
          if (sel.value !== cur) state.app.currency = await call('settings:currency', sel.value);
          for (const [name, v] of list) {
            const per = perOf(name);
            if (String(prices[name] ?? '') === v && (periods[name] || 'month') === per) continue;
            const r = await call('settings:licencePrice', { name, price: v === '' ? null : Number(v), per });
            state.app.licencePrices = r.prices;
            state.app.licencePeriods = r.periods;
          }
          for (const b of $$('[name=count]', root)) {
            const name = b.dataset.name;
            const out = !b.checked;
            if (out === licenceLeftOut(sample(name))) continue;
            // Back to the automatic choice when it matches it; otherwise remember yours.
            state.app.licenceLeaveOut = await call('settings:licenceLeaveOut', { name, leaveOut: out === auto(name) ? null : out });
          }
          close(true);
        } catch (ex) {
          err.textContent = friendly(ex);
        }
      };
    }
  );
  if (done) renderOverview($('#page'));
}

// One result of the baseline: what it found, the PowerShell job that fixes it (for this tenant
// or every tenant with the same problem), and accepting it as an exception.
async function baselineDetail(x, cid, all = []) {
  const v = x.base.find((b) => b.id === cid);
  if (!v) return;
  if (v.fix && !psMenuCache) psMenuCache = await call('ps:menu').catch(() => null);
  const fixTask = v.fix && psMenuTitle(v.fix.task);
  const taskInfo = v.fix && psMenuCache && psMenuCache.tasks.find((t) => t.id === v.fix.task);
  const looks = taskInfo && !taskInfo.change && !taskInfo.steps;
  const verb = looks ? 'Look into it' : 'Fix';
  const same = v.fix && taskInfo && taskInfo.many ? all.filter((y) => y !== x && y.base.some((b) => b.id === cid && (b.status === 'bad' || b.status === 'warn') && b.fix && b.fix.task === v.fix.task)) : [];
  const accepted = v.status === 'accepted';
  const shown = accepted ? v.was : v.status;
  const go = await modal(
    `<form autocomplete="off"><h2>${esc(v.label)}</h2>
        <p class="muted">${markEl(x.t.name)}${esc(x.t.name)}, report ${esc(fmtWhen(x.r.createdAt))}</p>
        <p><span class="bres ${esc(shown)}"><i class="bdot ${esc(shown)}"></i>${esc(BASE_WORD[shown] || '')}</span>${accepted ? ' <span class="muted">(accepted)</span>' : ''}</p>
        ${v.detail && v.detail.replace(/\.$/, '') !== BASE_WORD[shown] ? `<p><b>What the report found:</b> ${esc(v.detail)}</p>` : ''}
        ${whyOf(cid) ? `<p class="why-box"><b>Why it matters:</b> ${esc(whyOf(cid))}</p>` : ''}
        ${isStale(x.r) ? `<p class="hint warn-text">This is from a report ${daysSince(x.r.createdAt)} days old. Run it again for the current state.</p>` : ''}
        ${accepted ? `<p class="hint">Accepted ${v.note ? `because: ${esc(v.note)}` : 'with no reason given'}. It shows as accepted on the Overview and in both PDFs.</p>` : ''}
        ${
        v.fix && !accepted && shown !== 'ok'
          ? `<p class="hint">${verb} with the PowerShell job “${esc(fixTask || v.fix.task)}”. ${looks ? 'It only looks; it changes nothing.' : 'It shows the commands and asks before changing anything. The next report shows the result.'}</p>${same.length ? `<p class="hint">${same.length} other tenant${same.length === 1 ? ' has' : 's have'} the same: ${same.slice(0, 5).map((y) => esc(y.t.name)).join(', ')}${same.length > 5 ? '…' : ''}.</p>` : ''}`
          : !accepted && (shown === 'bad' || shown === 'warn')
            ? '<p class="hint">TenantHop has no job for this one. The report says where to change it.</p>'
            : ''
      }
        ${
        !accepted && (shown === 'bad' || shown === 'warn' || shown === 'unknown')
          ? `<details class="accept"><summary>Accept this for ${esc(x.t.name)}…</summary><p class="hint">For a known exception (a scanner that needs SMTP AUTH, say). It then shows as accepted instead of a problem, here and in the PDFs, until you take it back.</p>
                <label>Why <input name="note" maxlength="300" placeholder="Scanner in reception sends with SMTP AUTH" /></label>
                <button type="button" class="btn small" data-accept>Accept</button></details>`
          : ''
      }
        <div class="modal-actions"><button type="button" class="btn" data-cancel>Close</button>${accepted ? '<button type="button" class="btn" data-unaccept>Take back acceptance</button>' : ''}<button type="button" class="btn" data-report>Open report</button>${
        v.fix && !accepted && shown !== 'ok' ? `${same.length ? `<button type="button" class="btn" data-fix-all>${verb} for all ${same.length + 1}…</button>` : ''}<button class="btn primary">${verb} with PowerShell…</button>` : ''
      }</div></form>`,
    (root, close) => {
      $('[data-report]', root).onclick = () => close('report');
      const acc = $('[data-accept]', root);
      if (acc) acc.onclick = () => close({ accept: $('[name=note]', root).value.trim() });
      const un = $('[data-unaccept]', root);
      if (un) un.onclick = () => close('unaccept');
      const all2 = $('[data-fix-all]', root);
      if (all2) all2.onclick = () => close('fixall');
      $('form', root).onsubmit = (e) => {
        e.preventDefault();
        if (v.fix && !accepted) close('fix');
      };
    }
  );
  if (go === 'report') openReport(x.r.id);
  if (go === 'fix') powerShellMenu(x.t.id, v.fix);
  if (go === 'fixall') powerShellMenu(x.t.id, { ...v.fix, others: same.map((y) => y.t.id) });
  if (go === 'unaccept' || (go && go.accept !== undefined)) {
    try {
      await call('tenants:accept', { tenantId: x.t.id, checkId: cid, note: go === 'unaccept' ? null : go.accept });
      await loadTenants();
      toast(go === 'unaccept' ? 'Taken back. It shows as a problem again.' : 'Accepted.');
      // Redraw whichever page it was opened from (the Overview or the tenant page).
      if (!state.activeTabId) renderPage();
    } catch (ex) {
      showError(ex);
    }
  }
}

function psMenuTitle(taskId) {
  const task = psMenuCache && psMenuCache.tasks.find((t) => t.id === taskId);
  return task ? task.title : '';
}

async function runReportsFor(ids, { weekly = false } = {}) {
  const list = ids.filter((id) => tenantById(id) && !state.reportJobs[id]);
  if (!list.length) return;
  try {
    await call('reports:runMany', weekly ? { ids: list, weekly: true } : list);
    toast(`${plural(list.length, 'report')} queued.`);
  } catch (ex) {
    showError(ex);
  }
}
