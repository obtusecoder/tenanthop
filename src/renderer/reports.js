'use strict';
// TenantHop window: Weekly reports, the Reports page, running reports, and opening and saving them.
// The window's files share one set of names; index.html loads them in order (core.js first).

// ---- weekly reports

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// Tenants whose newest report is older than this week's report day (null when none, or off).
function weeklyDue() {
  const w = (state.app && state.app.weekly) || { day: -1 };
  if (!(w.day >= 0)) return null;
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() - w.day + 7) % 7));
  const since = d.getTime();
  const list = state.tenants.filter((t) => {
    if (state.reportJobs[t.id] || !accountsOf(t).some((a) => a.email)) return false;
    const r = latestReportFor(t.id);
    return !r || r.createdAt < since;
  });
  return list.length ? { since, list, mode: w.mode } : null;
}

function weeklySnoozed() {
  try {
    return Number(localStorage.getItem('tenanthop.weeklySnooze') || 0) > Date.now();
  } catch {
    return false;
  }
}

function drawWeekly() {
  const box = $('#weekly');
  if (!box) return;
  const due = weeklyDue();
  if (!due || weeklySnoozed()) {
    box.innerHTML = '';
    return;
  }
  const you = due.list.filter((t) => signInNeed(t).level === 'warn').length;
  box.innerHTML = `<div class="banner">${icon('list')}<span>Weekly reports: ${due.list.length} tenant${due.list.length === 1 ? ' is' : 's are'} due${due.list.length <= 4 ? ` (${due.list.map((t) => esc(t.name)).join(', ')})` : ''}.${you ? ` <span class="muted">${you} will need you to sign in.</span>` : ''}</span>
      <button class="btn small primary" data-weekly-run>Run ${due.list.length === 1 ? 'it' : 'them'}</button><button class="btn small" data-weekly-later>Tomorrow</button></div>`;
  $('[data-weekly-run]', box).onclick = () => runReportsFor(due.list.map((t) => t.id), { weekly: true });
  $('[data-weekly-later]', box).onclick = () => {
    const d = new Date();
    d.setHours(24, 0, 0, 0);
    try {
      localStorage.setItem('tenanthop.weeklySnooze', String(d.getTime()));
    } catch {
      /* ignore */
    }
    box.innerHTML = '';
  };
}

// In "run them for me" mode, starts the due reports once a day while TenantHop is open.
function weeklyAuto() {
  const due = weeklyDue();
  if (!due || due.mode !== 'auto' || weeklySnoozed()) return drawWeekly();
  const day = new Date().toDateString();
  let last = '';
  try {
    last = localStorage.getItem('tenanthop.weeklyAuto') || '';
    localStorage.setItem('tenanthop.weeklyAuto', day);
  } catch {
    /* ignore */
  }
  if (last === day) return drawWeekly();
  runReportsFor(due.list.map((t) => t.id), { weekly: true });
}
setInterval(() => {
  if (state.tenants.length && !$('#screen-main').hidden) weeklyAuto();
}, 60 * 60 * 1000);

// The Reports page: drawn once, then its parts (running, saved, people found) update on their own,
// so typing in the search box is never interrupted.
function renderReports(el) {
  el.innerHTML = `
      <div class="doc">
        <div class="doc-head">
          <div class="dt"><h2>Reports</h2><p class="muted">A report covers a tenant's users, admins and their MFA, licences, groups, mailboxes, devices and mail settings, what changed since the last report, and what's worth checking. Right-click a tenant and choose Run report, or run several at once. Reports are saved encrypted on this computer.</p></div>
          <button class="btn" data-run-many>Run for several tenants…</button>
        </div>
        <div class="q wide-q">${icon('search')}<input type="search" id="rsearch" placeholder="Search tenants, or a person or mailbox across the latest reports" value="${esc(state.reportQuery)}" autocomplete="off" spellcheck="false" /></div>
        <div id="rjobs"></div>
        <div id="rpeople"></div>
        <div id="rtable"></div>
      </div>`;
  $('[data-run-many]', el).onclick = () => runManyDialog();
  const rs = $('#rsearch', el);
  let timer = null;
  rs.oninput = () => {
    state.reportQuery = rs.value;
    drawReportTable();
    clearTimeout(timer);
    timer = setTimeout(searchPeople, 250);
  };
  drawReportJobs();
  drawReportTable();
  searchPeople();
}

function drawReportJobs() {
  const box = $('#rjobs');
  if (!box) return;
  const jobs = Object.values(state.reportJobs);
  box.innerHTML = jobs.length ? `<h3>Running</h3><div class="jobs">${jobs.map((j) => reportJobLine(j)).join('')}</div>` : '';
  paint(box);
  paintMeters(box);
  wireReportButtons(box);
}

function changesCell(r) {
  const s = r.summary || {};
  if (s.changes == null) return '<span class="muted">—</span>';
  if (!s.changes) return '<span class="muted">None</span>';
  return `<button class="link-btn" data-ropen="${esc(r.id)}" data-part="changes">${s.changes} since ${esc(fmtWhen(s.changesSince))}</button>`;
}

function drawReportTable() {
  const box = $('#rtable');
  if (!box) return;
  const q = state.reportQuery.trim().toLowerCase();
  const list = state.reports.filter((r) => !q || String(r.tenantName).toLowerCase().includes(q));
  const hasJobs = Object.keys(state.reportJobs).length > 0;
  box.innerHTML = list.length
    ? `${hasJobs || q ? `<h3>${q ? 'Reports for matching tenants' : 'Saved'}</h3>` : ''}<table class="list"><colgroup><col class="c-name" /><col class="c-date" /><col /><col /><col /><col /><col /><col class="c-act4" /></colgroup>
        <thead><tr><th>Tenant</th><th>Made</th><th>Users</th><th>Mailboxes</th><th>Changes</th><th>To check</th><th>Not included</th><th></th></tr></thead><tbody>${list
        .map((r) => {
          const s = r.summary || {};
          return r.unreadable
            ? `<tr><td class="muted">Unknown tenant</td><td>${esc(fmtDate(r.createdAt))}</td><td colspan="5" class="muted">Can't be opened (made before a backup was restored)</td>
                 <td class="actions"><button class="btn small danger" data-rdel="${esc(r.id)}">Delete</button></td></tr>`
            : `<tr data-rid="${esc(r.id)}"><td><span class="nm">${markEl(r.tenantName)}${esc(r.tenantName)}</span></td><td>${esc(fmtDate(r.createdAt))}</td>
                 <td>${s.users ?? '—'}</td><td>${s.mailboxes ?? '<span class="muted">—</span>'}</td>
                 <td>${changesCell(r)}</td>
                 <td>${s.issues ? `<span class="warn-text">${s.issues}</span>` : '<span class="muted">None</span>'}</td>
                 <td>${missingCell(r)}</td>
                 <td class="actions"><button class="btn small" data-ropen="${esc(r.id)}">Open</button><button class="btn small" data-rsave="${esc(r.id)}">Save a copy…</button><button class="btn small" data-rpdf="${esc(r.id)}">PDF…</button>${s.baseline ? `<button class="btn small" data-rclient="${esc(r.id)}" title="A short summary in plain words, to send to the client">Summary PDF…</button>` : ''}<button class="btn small danger" data-rdel="${esc(r.id)}">Delete</button></td></tr>`;
        })
        .join('')}</tbody></table>`
    : hasJobs
      ? ''
      : q
        ? q.length < 3
          ? '<p class="empty">No reports for a tenant with that name.</p>'
          : ''
        : '<p class="empty">No reports yet. Right-click a tenant and choose Run report.</p>';
  paint(box);
  wireReportButtons(box);
  $$('tr[data-rid]', box).forEach((tr) => (tr.ondblclick = () => openReport(tr.dataset.rid)));
}

// People and mailboxes in each tenant's newest report.
async function searchPeople() {
  const box = $('#rpeople');
  if (!box) return;
  const q = state.reportQuery.trim();
  if (q.length < 3) {
    box.innerHTML = '';
    return;
  }
  let hits = [];
  try {
    hits = await call('reports:search', q);
  } catch (ex) {
    showError(ex);
  }
  if (state.reportQuery.trim() !== q || !$('#rpeople')) return; // typed on since
  box.innerHTML = hits.length
    ? `<h3>People and mailboxes</h3><table class="list"><colgroup><col class="c-name" /><col class="c-date" /><col /><col /><col class="c-act2" /></colgroup>
        <thead><tr><th>Name</th><th>Address</th><th>What</th><th>Tenant</th><th></th></tr></thead><tbody>${hits
        .map(
          (h, i) => `<tr><td>${esc(h.name)}</td><td class="muted">${esc(h.address)}</td><td class="muted">${esc(h.kind)}</td>
            <td><span class="nm">${markEl(h.tenantName)}${esc(h.tenantName)}</span> <span class="muted small">report ${esc(fmtWhen(h.createdAt))}</span></td>
            <td class="actions">${tenantById(h.tenantId) ? `<button class="btn small" data-user="${i}" title="${/mailbox|contact/i.test(h.kind) ? 'Opens the tenant in Exchange, with the address copied for its search box' : 'Opens their user page in Entra'}">Open in ${/mailbox|contact/i.test(h.kind) ? 'Exchange' : 'Entra'}</button>` : ''}<button class="btn small" data-ropen="${esc(h.reportId)}">Open report</button></td></tr>`
        )
        .join('')}</tbody></table>`
    : `<p class="muted">Nobody called "${esc(q)}" in the latest reports.</p>`;
  paint(box);
  wireReportButtons(box);
  $$('[data-user]', box).forEach((b) => (b.onclick = () => openUser(hits[Number(b.dataset.user)])));
}

// Pick tenants (by tag or one by one) and queue a report for each.
// only: show just these tenants (from the Overview's "no report" or "over 30 days old"),
// none ticked, so you pick which to run.
async function runManyDialog({ only = null, title = 'Run reports for several tenants', lead = '' } = {}) {
  const tenants = [...state.tenants].filter((t) => !only || only.includes(t.id)).sort((a, b) => a.name.localeCompare(b.name));
  if (!tenants.length) return toast(only ? 'Those tenants are no longer saved.' : 'Add a tenant first.');
  const tags = only ? [] : allTags();
  const ids = await modal(
    `<form novalidate><h2>${esc(title)}</h2>
        ${lead ? `<p>${esc(lead)}</p>` : ''}
        ${only ? '<div class="row chips"><button type="button" class="chip" data-pick-all>Tick all</button><button type="button" class="chip" data-pick-none>None</button></div>' : ''}
        <p class="muted">Up to 3 reports run at the same time. Sign-ins happen one tenant at a time: if one needs you to sign in or do MFA, TenantHop opens it and waits for you, then signs in the next while the others carry on.</p>
        ${tags.length ? `<div class="row chips">${tags.map((t) => `<button type="button" class="chip" data-pick-tag="${esc(t)}">${esc(t)}</button>`).join('')}<button type="button" class="chip" data-pick-all>All</button><button type="button" class="chip" data-pick-none>None</button></div>` : ''}
        <div class="picklist">${tenants
        .map((t) => {
          const need = signInNeed(t);
          return `<label class="check"><input type="checkbox" name="t" value="${esc(t.id)}" ${state.reportJobs[t.id] || need.level === 'bad' ? 'disabled' : ''} /><span class="nm">${markEl(t.name)}${esc(t.name)}</span>${t.tags.length ? `<span class="muted small">${esc(t.tags.join(', '))}</span>` : ''}${state.reportJobs[t.id] ? '<span class="muted small">already running</span>' : `<span class="hb ${esc(need.level)} need" title="${esc(need.title)}">${esc(need.text)}</span>`}</label>`;
        })
        .join('')}</div>
        <p class="hint" data-need></p>
        <p class="error" data-err></p>
        <div class="modal-actions"><button type="button" class="btn" data-cancel>Cancel</button><button class="btn primary" data-run-go>Run reports</button></div></form>`,
    (root, close) => {
      const boxes = $$('input[name=t]', root).filter((b) => !b.disabled);
      const goBtn = $("[data-run-go]", root);
      const count = () => {
        const picked = boxes.filter((b) => b.checked);
        const n = picked.length;
        goBtn.textContent = n ? `Run ${n} report${n === 1 ? '' : 's'}` : 'Run reports';
        // Which of the ticked ones will need you, so you know whether to stay nearby.
        const needs = picked.map((b) => signInNeed(tenantById(b.value)));
        const you = needs.filter((x) => x.level === 'warn').length;
        const mfa = needs.filter((x) => x.level === 'info').length;
        $('[data-need]', root).textContent = n
          ? [you && `${you} need${you === 1 ? 's' : ''} you to sign in (passkey, no password saved, or failed last time)`, mfa && `${mfa} will type the saved password; approve MFA if Microsoft asks`, n - you - mfa > 0 && `${n - you - mfa} already signed in`].filter(Boolean).join('. ') + '.'
          : '';
      };
      boxes.forEach((b) => (b.onchange = count));
      $$('[data-pick-tag]', root).forEach(
        (c) =>
          (c.onclick = () => {
            const tag = c.dataset.pickTag.toLowerCase();
            for (const b of boxes) if (tenantById(b.value).tags.some((x) => x.toLowerCase() === tag)) b.checked = true;
            count();
          })
      );
      const all = $('[data-pick-all]', root);
      if (all) all.onclick = () => (boxes.forEach((b) => (b.checked = true)), count());
      const none = $('[data-pick-none]', root);
      if (none) none.onclick = () => (boxes.forEach((b) => (b.checked = false)), count());
      $('form', root).onsubmit = (e) => {
        e.preventDefault();
        const picked = boxes.filter((b) => b.checked).map((b) => b.value);
        if (!picked.length) return ($('[data-err]', root).textContent = 'Tick at least one tenant.');
        close(picked);
      };
    },
    { cls: 'wide' }
  );
  if (!ids) return;
  try {
    await call('reports:runMany', ids);
    toast(`${ids.length} report${ids.length === 1 ? '' : 's'} queued.`);
  } catch (ex) {
    showError(ex);
  }
}



// Which parts a report is missing. Clicking opens the report at its explanation.
function missingCell(r) {
  const s = r.summary || {};
  if (!s.partial) return '<span class="muted">Nothing</span>';
  const list = Array.isArray(s.missing) ? s.missing : [];
  const n = list.length;
  const title = list.map((m) => `${m.name}${m.kind === 'licence' ? ' (not in this tenant\'s licences)' : ''}`).join('\n');
  // Reports made before 1.3.1 don't record which parts are missing.
  if (!n) return '<span class="muted" title="This report was made before TenantHop listed the missing parts. Run the report again to see which parts and why.">Some parts</span>';
  return `<button class="link-btn" data-ropen="${esc(r.id)}" data-part="missing" title="${esc(title)}">${n} part${n === 1 ? '' : 's'}, see why</button>`;
}

function wireReportButtons(root) {
  $$('[data-ropen]', root).forEach((b) => (b.onclick = () => openReport(b.dataset.ropen, b.dataset.part)));
  $$('[data-rsave]', root).forEach(
    (b) =>
      (b.onclick = async () => {
        try {
          if (await call('reports:save', b.dataset.rsave)) toast('Report saved.');
        } catch (ex) {
          showError(ex);
        }
      })
  );
  $$('[data-rdel]', root).forEach(
    (b) =>
      (b.onclick = async () => {
        if (!(await confirmBox('Delete this report?', 'The saved report will be removed from this computer. Copies you saved elsewhere are not affected.', 'Delete', true))) return;
        try {
          await call('reports:remove', b.dataset.rdel);
          await loadReports();
          refreshReportViews();
        } catch (ex) {
          showError(ex);
        }
      })
  );
  $$('[data-rpdf]', root).forEach(
    (b) =>
      (b.onclick = async () => {
        const label = b.textContent;
        b.disabled = true;
        b.textContent = 'Saving…';
        try {
          if (await call('reports:pdf', b.dataset.rpdf)) toast('PDF saved.');
        } catch (ex) {
          showError(ex);
        } finally {
          b.disabled = false;
          b.textContent = label;
        }
      })
  );
  $$('[data-rclient]', root).forEach(
    (b) =>
      (b.onclick = async () => {
        const label = b.textContent;
        b.disabled = true;
        b.textContent = 'Saving…';
        try {
          if (await call('reports:clientPdf', b.dataset.rclient)) toast('Summary saved.');
        } catch (ex) {
          showError(ex);
        } finally {
          b.disabled = false;
          b.textContent = label;
        }
      })
  );
  $$('[data-cancel-report]', root).forEach((b) => (b.onclick = () => call('reports:cancel', b.dataset.cancelReport).catch(showError)));
  $$('[data-run-report]', root).forEach((b) => (b.onclick = () => runReport(b.dataset.runReport)));
}

async function openReport(id, part) {
  try {
    await call('reports:open', part ? { id, part } : id);
  } catch (ex) {
    showError(ex);
  }
}

async function runReport(tenantId) {
  try {
    await call('reports:run', tenantId);
  } catch (ex) {
    showError(ex);
  }
}

async function loadReports() {
  try {
    state.reports = await call('reports:list');
    const running = await call('reports:running');
    state.reportJobs = {};
    for (const j of running) state.reportJobs[j.tenantId] = j;
  } catch {
    /* locked: lists stay empty */
  }
}

// Redraws only what shows reports, so typing elsewhere isn't interrupted.
function refreshReportViews() {
  if (!state.activeTabId && state.page === 'reports') {
    drawReportJobs();
    drawReportTable();
  }
  if (!state.activeTabId && state.page === 'tenants') {
    renderTable(); // health badges come from reports
    drawWeekly();
    drawStart();
  }
  if (!state.activeTabId && state.page === 'overview') renderOverview($('#page'));
  if (!state.activeTabId && state.page === 'tenant') renderTenantPage($('#page'));
  renderStatus();
}

async function onReportProgress(j) {
  if (['done', 'failed', 'cancelled'].includes(j.state)) {
    delete state.reportJobs[j.tenantId];
    setLastFail(j.tenantId, j.state === 'failed' ? { error: j.error, detail: j.detail || '', at: Date.now() } : null);
    if (j.state === 'done') {
      await loadReports();
      await loadTenants().catch(() => {}); // a report can save the tenant ID it found
      toast(`The report for ${j.name} is ready.`);
    } else if (j.state === 'failed') {
      const msg = friendly({ message: j.error });
      toast(j.detail ? `${msg} ${j.detail}` : msg, { kind: 'error', ms: 12000 });
    } else toast('The report was cancelled.');
    refreshReportViews();
    return;
  }
  const isNew = !state.reportJobs[j.tenantId];
  state.reportJobs[j.tenantId] = j;
  if (!state.activeTabId && state.page === 'reports') {
    drawReportJobs();
    if (isNew) drawReportTable();
  }
  if (!state.activeTabId && state.page === 'tenant' && state.tenantPageId === j.tenantId) {
    const bar = $('.tpage .tp-job');
    if (isNew || !bar) renderTenantPage($('#page'));
    else {
      bar.innerHTML = icon('list') + reportJobLine(j, { compact: true });
      paintMeters(bar);
      wireReportButtons(bar);
    }
  }
  if (!state.activeTabId && state.page === 'tenants' && state.selectedId === j.tenantId) {
    const box = $('#detail-report');
    if (box && !isNew) {
      box.innerHTML = detailReportHtml(tenantById(j.tenantId));
      paint(box);
      paintMeters(box);
      wireReportButtons(box);
    } else renderDetail();
  }
  renderStatus();
}

// Secure Score over time: the newest report's weekly points, plus the score of older reports.
function scoreSpark(tenantId) {
  const pts = new Map();
  for (const r of state.reports) {
    if (r.unreadable || r.tenantId !== tenantId || !r.summary) continue;
    if (r.summary.score) pts.set(Math.round(r.createdAt / 864e5), r.summary.score.pct);
    for (const [at, pct] of r.summary.scoreHistory || []) {
      const day = Math.round(at / 864e5);
      if (!pts.has(day)) pts.set(day, pct);
    }
  }
  const list = [...pts.entries()].sort((a, b) => a[0] - b[0]).slice(-60);
  if (list.length < 2) return '';
  const d0 = list[0][0];
  const d1 = list[list.length - 1][0];
  const lo = Math.max(0, Math.min(...list.map((p) => p[1])) - 5);
  const hi = Math.min(100, Math.max(...list.map((p) => p[1])) + 5);
  const x = (d) => ((d - d0) / Math.max(1, d1 - d0)) * 100;
  const y = (v) => 40 - ((v - lo) / Math.max(1, hi - lo)) * 36;
  const first = list[0][1];
  const lastV = list[list.length - 1][1];
  const diff = Math.round((lastV - first) * 10) / 10;
  const day = (n) => shortDate(n * 864e5);
  return `<div class="spark" title="Secure Score from ${esc(day(d0))} (${first}%) to ${esc(day(d1))} (${lastV}%)">
      <svg viewBox="0 0 100 42" preserveAspectRatio="none" role="img" aria-label="Secure Score over time"><polyline points="${list.map((p) => `${x(p[0]).toFixed(2)},${y(p[1]).toFixed(2)}`).join(' ')}" /></svg>
      <div class="sp-cap"><span>Secure Score since ${esc(day(d0))}</span><span>${diff > 0 ? `up ${diff} points` : diff < 0 ? `down ${-diff} points` : 'no change'}</span></div></div>`;
}

function detailReportHtml(t) {
  if (!t) return '';
  const job = state.reportJobs[t.id];
  if (job) return reportJobLine(job, { compact: true });
  const mine = state.reports.filter((r) => r.tenantId === t.id && !r.unreadable).slice(0, 3);
  const last = mine[0];
  return `<p class="last-report">${last ? `Last report <b>${esc(fmtAgo(last.createdAt))}</b>` : 'No report yet'}</p>
      ${scoreSpark(t.id)}
      <button class="btn small" data-run-report="${esc(t.id)}">Run report</button>${last && last.summary && last.summary.baseline ? `<button class="btn small" data-rclient="${esc(last.id)}" title="A short summary in plain words, to send to the client">Summary PDF…</button>` : ''}
      ${mine.length ? `<ul class="rlist">${mine.map((r) => `<li><button class="link-btn" data-ropen="${esc(r.id)}">${esc(reportWhen(r.createdAt))}</button>${r.summary && r.summary.issues ? `<span class="warn-text">${r.summary.issues} to check</span>` : ''}</li>`).join('')}</ul>` : ''}`;
}
