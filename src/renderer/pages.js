'use strict';
// TenantHop window: Updates, What's new, switching pages, Activity, the recycle bin, backups and the report progress line.
// The window's files share one set of names; index.html loads them in order (core.js first).

// ------------------------------------------------------------ updates

function renderUpdate() {
  const u = state.app && state.app.update;
  $('#update-area').hidden = !u;
  if (!u || state.updating) return;
  $('#update-text').textContent = `Version ${u.version} available`;
  $('#update-get').textContent = u.canInstall ? 'Update now' : 'Download';
  $('#update-get').hidden = false;
  $('#update-progress').hidden = true;
}
function showProgress(text, percent) {
  $('#update-text').textContent = text;
  $('#update-get').hidden = true;
  $('#update-progress').hidden = false;
  $('#update-bar').style.width = `${Math.max(0, Math.min(100, percent))}%`;
}
$('#update-get').onclick = async () => {
  const u = state.app && state.app.update;
  if (!u) return;
  if (!u.canInstall) return call('app:openRelease', u.url).catch(showError);
  state.updating = true;
  showProgress('Downloading update 0%', 0);
  try {
    await call('app:installUpdate');
  } catch (ex) {
    state.updating = false;
    renderUpdate();
    showError(ex);
  }
};
api.on('app:update-progress', ({ percent, installing, failed }) => {
  if (failed || !state.updating) return;
  if (installing) showProgress('Installing…', 100);
  else showProgress(`Downloading update ${percent}%`, percent);
});
api.on('app:update', (u) => {
  const isNew = !(state.app && state.app.update && state.app.update.version === (u && u.version));
  if (state.app) state.app.update = u;
  renderUpdate();
  // Settings shows Update now beside Check now.
  if (isNew && state.page === 'settings' && !state.activeTabId && !openModals) renderPage();
});

// ---- what's new (once, after an update)
function whatsNewHtml(entries) {
  return entries.map((e) => `<h3>Version ${esc(e.version)}</h3><ul>${e.changes.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>`).join('');
}
async function showWhatsNew(w, { checkData = false } = {}) {
  const done = modal(
    `<div class="whats-new"><h2>What's new in TenantHop ${esc(w.version)}</h2>${checkData ? '<div class="dc-box" data-dc><p class="muted"><span class="spinner"></span> Checking your saved data opens…</p></div>' : ''}${whatsNewHtml(w.entries)}
        <div class="modal-actions"><button class="btn primary" data-cancel>OK</button></div></div>`,
    () => {}
  );
  if (checkData) fillDataCheck($('[data-dc]'), 'Checked after updating');
  await done;
}
async function maybeShowWhatsNew() {
  const w = state.app && state.app.whatsNew;
  if (!w || state.whatsNewShown) return;
  state.whatsNewShown = true;
  call('app:whatsNewSeen').catch(() => {});
  await showWhatsNew(w, { checkData: true });
}

// ---- saved data check: tenants and logins, reports and backups still open
const DC_LEVEL = { ok: ['Fine', 'ok'], warn: ['Look at this', 'warn'], bad: ['Problem', 'bad'] };
function dataCheckHtml(r, title) {
  const head = r.level === 'ok' ? 'Everything opens.' : r.level === 'warn' ? 'Everything opens, but look at the items marked below.' : 'Something didn\'t open. See below.';
  return `<h3>${esc(title)}</h3><p>${head}</p><ul class="dc-list">${r.items
    .map((i) => `<li><span class="pill ${DC_LEVEL[i.level][1]}">${DC_LEVEL[i.level][0]}</span><b>${esc(i.what)}</b><span>${esc(i.text)}</span></li>`)
    .join('')}</ul>`;
}
async function fillDataCheck(box, title) {
  if (!box) return;
  try {
    const r = await call('app:dataCheck');
    box.innerHTML = dataCheckHtml(r, title);
  } catch (ex) {
    box.innerHTML = `<h3>${esc(title)}</h3><p class="error">The check couldn't run: ${esc(friendly(ex))}</p>`;
  }
}
async function showDataCheck() {
  const done = modal(
    `<div class="whats-new"><h2>Check saved data</h2><p class="muted">Opens your tenants and logins, each tenant's newest report, and the newest backup, to make sure they still work. Nothing is changed.</p>
        <div class="dc-box" data-dc><p class="muted"><span class="spinner"></span> Checking…</p></div>
        <div class="modal-actions"><button class="btn primary" data-cancel>OK</button></div></div>`,
    () => {}
  );
  fillDataCheck($('[data-dc]'), 'Result');
  await done;
}
async function showChangelog() {
  try {
    const log = await call('app:changelog');
    const current = log.filter((e) => !isNewerVersion(e.version, state.app.version));
    await showWhatsNew({ version: state.app.version, entries: current.slice(0, 6) });
  } catch (ex) {
    showError(ex);
  }
}

// ------------------------------------------------------------ pages

function goPage(page) {
  if (page === 'backups') page = 'settings'; // Backups are a section of Settings
  state.page = page;
  if (state.activeTabId) selectTab(null); // tabs:changed will draw the page
  else {
    renderTabs();
    renderPage();
  }
}

function renderPage() {
  state.coverFor = null;
  const el = $('#page');
  if (state.page !== 'tenants') el.innerHTML = '';
  if (state.page === 'activity') return renderActivity(el);
  if (state.page === 'reports') return renderReports(el);
  if (state.page === 'overview') return renderOverview(el);
  if (state.page === 'tenant') return renderTenantPage(el);
  if (state.page === 'mail') return renderMailCheck(el);
  if (state.page === 'settings') return renderSettings(el);
  if (state.page === 'bin') return renderBin(el);
  if (!$('.tenants', el)) el.innerHTML = '';
  renderTenantsPage(el);
}

$$('.menu button').forEach((b) => (b.onclick = () => goPage(b.dataset.go)));

// ---- activity
async function renderActivity(el) {
  let list = [];
  try {
    await call('ps:results').catch(() => 0);
    list = await call('activity:list', { days: state.activityDays });
  } catch (ex) {
    showError(ex);
  }
  if (state.page !== 'activity' || state.activeTabId) return;
  const totals = new Map();
  for (const e of list) {
    const k = e.name;
    const t = totals.get(k) || { name: k, sessions: 0, ms: 0, finished: 0, open: 0 };
    t.sessions++;
    if (e.end) {
      t.ms += e.durationMs;
      t.finished++;
    } else if (!e.unknownEnd) t.open++;
    totals.set(k, t);
  }
  const sum = [...totals.values()].sort((a, b) => b.ms - a.ms);
  el.innerHTML = `
      <div class="doc">
        <div class="doc-head">
          <div class="dt"><h2>Activity</h2><p class="muted">Time runs from opening a tenant until its last tab closes. Kept for a year, encrypted with your logins, and never sent anywhere.</p></div>
          <div class="seg">${[7, 30, 90].map((d) => `<button data-days="${d}" class="${state.activityDays === d ? 'on' : ''}">${d} days</button>`).join('')}</div>
          <button class="btn" data-export ${list.length ? '' : 'disabled'}>Export CSV…</button>
          <button class="btn danger" data-clear ${list.length ? '' : 'disabled'}>Clear history</button>
        </div>
        ${
        list.length
          ? `<h3>Time per tenant</h3>
               <div class="totals">${sum
               .map(
                 (t) => `<div class="total">${markEl(t.name)}<div class="tx"><b>${esc(t.name)}</b>
                   <span>${t.finished ? esc(fmtDuration(t.ms)) : t.open ? 'Open now' : 'Time unknown'} in ${plural(t.sessions, 'session')}</span></div></div>`
               )
               .join('')}</div>
               <h3>Sessions</h3>
               <table class="list"><colgroup><col class="c-name" /><col class="c-date" /><col class="c-date" /><col /></colgroup>
               <thead><tr><th>Tenant</th><th>Opened</th><th>Closed</th><th>Time</th></tr></thead><tbody>${list
               .map(
                 (e) => `<tr><td><span class="nm">${markEl(e.name)}${esc(e.name)}</span>${psLogHtml(e)}</td><td>${esc(fmtDate(e.start))}</td>
                   <td class="muted">${e.end ? esc(fmtTime(e.end)) : e.unknownEnd ? 'Unknown' : 'Still open'}</td>
                   <td>${e.end ? esc(fmtDuration(e.durationMs)) : '<span class="muted">—</span>'}</td></tr>`
               )
               .join('')}</tbody></table>`
          : `<p class="empty">No tenants opened in the last ${state.activityDays} days.</p>`
      }
      </div>`;
  paint(el);
  $$('[data-days]', el).forEach(
    (b) =>
      (b.onclick = () => {
        state.activityDays = Number(b.dataset.days);
        renderActivity(el);
      })
  );
  $('[data-export]', el).onclick = async () => {
    try {
      if (await call('activity:export')) toast('Activity exported.');
    } catch (ex) {
      showError(ex);
    }
  };
  $('[data-clear]', el).onclick = async () => {
    if (!(await confirmBox('Clear activity history?', 'Every recorded session will be deleted. Your tenants are not affected.', 'Clear history', true))) return;
    try {
      await call('activity:clear');
      renderActivity(el);
    } catch (ex) {
      showError(ex);
    }
  };
}

// What a PowerShell job did (from its window's log), folded under its Activity row.
function psLogHtml(e) {
  if (!Array.isArray(e.log) || !e.log.length) return /\(PowerShell/.test(e.name) ? '<div class="muted small">No details: the window closed straight away, or the job ran before version 2.2.0.</div>' : '';
  const n = (k) => e.log.filter((l) => l.kind === k).length;
  const parts = [n('done') && `${n('done')} done`, n('skipped') && `${n('skipped')} skipped`, n('failed') && `${n('failed')} didn't work`, n('looked') && 'looked'].filter(Boolean);
  const WORD = { start: 'Started', done: 'Done', skipped: 'Skipped', failed: "Didn't work", looked: 'Looked', finished: 'Finished' };
  return `<details class="pslog"><summary class="${n('failed') ? 'bad-t' : ''}">${esc(parts.join(', ') || 'Started')}</summary><ul>${e.log
    .map((l) => `<li class="k-${esc(l.kind)}"><span class="muted small">${esc(fmtTime(l.at))}</span> <b>${esc(WORD[l.kind] || l.kind)}</b> ${esc(l.text)}</li>`)
    .join('')}</ul></details>`;
}

// ---- recycle bin
function renderBin(el) {
  const items = [...state.deleted].sort((a, b) => b.deletedAt - a.deletedAt);
  el.innerHTML = `
      <div class="doc">
        <div class="doc-head"><div class="dt"><h2>Recycle bin</h2><p class="muted">Deleted tenants stay here for 30 days, then they are removed for good.</p></div>
          <button class="btn danger" data-empty ${items.length ? '' : 'disabled'}>Empty recycle bin</button></div>
        ${
        items.length
          ? `<table><thead><tr><th>Tenant</th><th>Deleted</th><th>Removed in</th><th></th></tr></thead><tbody>
            ${items
            .map(
              (t) => `<tr><td><span class="nm">${markEl(t.name)}${esc(t.name)}</span></td>
                <td>${esc(fmtDate(t.deletedAt))}</td><td>${daysLeft(t.purgeAt)} days</td>
                <td class="actions"><button class="btn small" data-restore="${esc(t.id)}">Restore</button>
                <button class="btn small danger" data-purge="${esc(t.id)}">Delete forever</button></td></tr>`
            )
            .join('')}</tbody></table>`
          : '<p class="empty">The recycle bin is empty.</p>'
      }
      </div>`;
  paint(el);
  $$('[data-restore]', el).forEach(
    (b) =>
      (b.onclick = async () => {
        try {
          await call('tenants:restore', b.dataset.restore);
          toast('Tenant restored.');
        } catch (ex) {
          showError(ex);
        }
        await loadTenants().catch(showError);
        renderAll();
      })
  );
  $$('[data-purge]', el).forEach(
    (b) =>
      (b.onclick = async () => {
        if (!(await confirmBox('Delete forever?', 'This tenant and its saved password will be removed permanently. This cannot be undone.', 'Delete forever', true))) return;
        await call('tenants:purge', b.dataset.purge).catch(showError);
        await loadTenants().catch(showError);
        renderAll();
      })
  );
  $('[data-empty]', el).onclick = async () => {
    if (!(await confirmBox('Empty the recycle bin?', `${items.length} tenant(s) will be removed permanently. This cannot be undone.`, 'Empty recycle bin', true))) return;
    await call('tenants:emptyBin').catch(showError);
    await loadTenants().catch(showError);
    renderAll();
  };
}

// ---- backups (a section of Settings)
async function renderBackupList() {
  const box = $('#bk-list');
  if (!box) return;
  let backups = { dir: state.app.backupDir, items: [] };
  try {
    backups = await call('backups:list');
  } catch (ex) {
    showError(ex);
  }
  if (!$('#bk-list')) return;
  $('#bk-dir').textContent = backups.dir;
  const copy = $('#bk-copy');
  if (copy) copy.textContent = backups.copyDir ? `Also copied to ${backups.copyDir}` : 'Not copied anywhere else yet.';
  const rc = $('#bk-reports');
  if (rc) rc.textContent = backups.reports ? `${plural(backups.reports, 'report')} kept in the backups, including any deleted since.` : '';
  box.innerHTML = backups.items.length
    ? `<table class="list compact"><thead><tr><th>Made</th><th>Type</th><th></th></tr></thead><tbody>${backups.items
        .map((b) => `<tr><td>${esc(fmtDate(b.created))}</td><td class="muted">${esc(b.reason === 'first' ? 'After setup' : b.reason === 'weekly' ? 'Weekly' : b.reason === 'manual' ? 'Made by you' : b.reason || '')}</td><td class="actions"><button class="btn small" data-bk-parts="${esc(b.file)}" title="Choose what to bring back from this backup, without replacing what's here">Bring back…</button><button class="btn small" data-bk-restore="${esc(b.file)}" title="Put the tenants and logins back exactly as they were in this backup">Restore all</button></td></tr>`)
        .join('')}</tbody></table>`
    : '<p class="muted">No backups yet.</p>';
  $$('[data-bk-parts]', box).forEach((b) => (b.onclick = () => bringBack(b.dataset.bkParts)));
  $$('[data-bk-restore]', box).forEach(
    (b) =>
      (b.onclick = async () => {
        const ok = await confirmBox('Restore this backup?', 'All open tenant tabs will close and your current saved logins will be replaced by the ones in this backup. A copy of the current data is kept as "before-restore.json" in the data folder.', 'Restore', true);
        if (!ok) return;
        try {
          state.app = await call('backups:restore', b.dataset.bkRestore);
          toast('Backup restored.');
          state.page = 'tenants';
          applyAppState();
        } catch (ex) {
          showError(ex);
          await refreshState().catch(() => {});
        }
      })
  );
}

// Choose what to bring back from a backup: only adds what's missing, never replaces.
async function bringBack(file) {
  let info;
  try {
    info = await call('backups:inspect', file);
  } catch (ex) {
    return showError(ex);
  }
  const parts = await choicesBox({
    title: `Bring back from the backup of ${fmtDate(info.created)}`,
    text: 'Only what is missing here is added; nothing here is replaced. A backup of how things are now is made first.',
    items: [
      { key: 'tenants', label: `Tenants and their logins: ${info.missingTenants.length} missing here`, hint: info.missingTenants.length ? info.missingTenants.slice(0, 6).join(', ') + (info.missingTenants.length > 6 ? ` and ${info.missingTenants.length - 6} more` : '') : 'All of them are here already.', checked: info.missingTenants.length > 0, disabled: !info.missingTenants.length },
      { key: 'accepted', label: `Accepted checks (${info.accepted} in the backup)`, hint: 'Fills in any a tenant here has lost.', checked: info.accepted > 0, disabled: !info.accepted },
      { key: 'activity', label: `Activity (${info.activity} entries)`, hint: 'Adds back entries missing here.', checked: info.activity > 0, disabled: !info.activity },
      { key: 'reports', label: `Reports: ${info.missingReports} missing here`, hint: info.missingReports ? 'Deleted reports kept in the backups.' : 'All of them are here already.', checked: info.missingReports > 0, disabled: !info.missingReports },
      { key: 'settings', label: 'Settings', hint: info.settings ? 'Prices, your company name and logo, weekly reports and the rest, as they were then. This one replaces your current settings.' : 'This backup was made before settings were backed up.', checked: false, disabled: !info.settings },
    ],
    okLabel: 'Bring back',
  });
  if (!parts) return;
  try {
    const r = await call('backups:restoreParts', { file, parts });
    state.app = r.state;
    await loadTenants();
    await loadReports().catch(() => {});
    renderAll();
    const done = [r.tenants && `${plural(r.tenants, 'tenant')}`, r.reports && `${plural(r.reports, 'report')}`, r.activity && `${r.activity} Activity entries`, r.settings && 'settings'].filter(Boolean);
    toast(done.length ? `Brought back: ${done.join(', ')}.` : 'Nothing was missing.', { ms: 9000 });
  } catch (ex) {
    showError(ex);
  }
}

function wireBackupSection(el) {
  $('[data-bk-copy]', el).onclick = async () => {
    try {
      const dir = await call('backups:copyFolder', false);
      if (dir) toast('Backups are now copied there too, and a copy was made just now.');
      renderBackupList();
    } catch (ex) {
      showError(ex);
    }
  };
  $('[data-bk-copy-off]', el).onclick = async () => {
    await call('backups:copyFolder', true).catch(showError);
    toast('Backups are no longer copied to a second folder.');
    renderBackupList();
  };
  $('[data-bk-now]', el).onclick = async () => {
    try {
      await call('backups:now');
      toast('Backup made.');
      renderBackupList();
    } catch (ex) {
      showError(ex);
    }
  };
  $('[data-bk-open]', el).onclick = () => call('backups:openFolder').catch(showError);
  $('[data-bk-change]', el).onclick = async () => {
    try {
      const dir = await call('backups:changeFolder');
      if (dir) {
        state.app.backupDir = dir;
        toast('Backup folder changed.');
        renderBackupList();
      }
    } catch (ex) {
      showError(ex);
    }
  };
  renderBackupList();
}

// ---- reports
function reportWhen(ms) {
  return fmtDate(ms);
}

function reportJobLine(j, { compact = false } = {}) {
  const pct = j.total ? Math.round((j.done / j.total) * 100) : 0;
  return `<div class="job">${compact ? '' : markEl(j.name)}<div class="tx">${compact ? '' : `<b>${esc(j.name)}</b>`}<span>${esc(j.step || 'Starting')}${j.state === 'running' && j.total ? ` (${j.done + 1} of ${j.total})` : ''}</span>
      <span class="meter"><i data-pct="${pct}"></i></span></div><button class="btn small" data-cancel-report="${esc(j.tenantId)}">Cancel</button></div>`;
}

function paintMeters(root) {
  $$('.meter i, .fill i', root).forEach((i) => i.style.setProperty('width', `${i.dataset.pct}%`));
}
