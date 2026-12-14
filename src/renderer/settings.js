'use strict';
// TenantHop window: Settings, and import and export.
// The window's files share one set of names; index.html loads them in order (core.js first).

function renderSettings(el) {
  const a = state.app;
  const weekly = a.weekly || { day: -1, mode: 'remind' };
  const sec = (title, hint, body) => `<div class="section"><div class="sl"><h3>${title}</h3>${hint ? `<p class="hint">${hint}</p>` : ''}</div><div class="sr">${body}</div></div>`;
  el.innerHTML = `
      <div class="doc">
        <div class="doc-head"><div class="dt"><h2>Settings</h2></div></div>
        ${sec(
        'Appearance',
        '',
        `<div class="seg">${['system', 'light', 'dark'].map((t) => `<button data-theme="${t}" class="${a.theme === t ? 'on' : ''}">${t === 'system' ? 'Match system' : t[0].toUpperCase() + t.slice(1)}</button>`).join('')}</div>
           <div class="row"><span class="muted">Text size</span><div class="seg">${[
           [1, 'Normal'],
           [1.15, 'Larger'],
           [1.3, 'Largest'],
         ]
           .map(([z, label]) => `<button data-text-size="${z}" class="${Number(a.textSize || 1) === z ? 'on' : ''}">${label}</button>`)
           .join('')}</div></div>
           <div class="row"><label class="check flat">Open on <select data-start-page class="autow"><option value="overview" ${startPage() === 'overview' ? 'selected' : ''}>the Overview (once there's a report)</option><option value="tenants" ${startPage() === 'tenants' ? 'selected' : ''}>the tenant list</option></select></label></div>
           ${startHidden() ? '<div class="row"><button class="btn" data-start-show>Show the getting started list again</button></div>' : ''}`
      )}
        ${sec(
        'Security',
        a.needsPassword
          ? 'TenantHop asks for your app password when it opens.'
          : `Your logins are encrypted and locked to this ${a.platform === 'win32' ? 'Windows ' : ''}user account. Anyone signed in as you can open TenantHop.`,
        (a.needsPassword
          ? `<div class="row"><button class="btn" data-pw-change>Change app password</button>
               ${a.osProtection ? '<button class="btn" data-pw-remove>Stop asking for a password</button>' : ''}</div>
               <div class="row"><label class="check flat">Lock after
                 <select data-autolock class="autow">${[0, 5, 10, 15, 30, 60]
                 .map((m) => `<option value="${m}" ${Number(a.autoLockMinutes) === m ? 'selected' : ''}>${m ? m + ' minutes idle' : 'Never'}</option>`)
                 .join('')}</select></label></div>`
          : '<div class="row"><button class="btn" data-pw-set>Also require an app password</button></div>') +
          `<div class="row"><label class="check flat">Close tenant tabs left unused for
              <select data-idle class="autow">${[0, 1, 2, 4, 8]
              .map((h) => `<option value="${h}" ${Number(a.idleCloseHours) === h ? 'selected' : ''}>${h ? h + (h === 1 ? ' hour' : ' hours') : 'Never close them'}</option>`)
              .join('')}</select></label></div>
             <p class="hint">Closing them also signs them out. A tenant's tabs only close when none of them has been used for that long.</p>
             ${a.pageCacheAvailable ? `<div class="row"><label class="check flat"><input type="checkbox" data-pagecache ${a.pageCache ? 'checked' : ''} /><span>Share Microsoft's page files between tenants</span></label><button class="btn small" data-pagecache-clear>Clear</button><span class="muted small" data-pagecache-size></span></div>
             <p class="hint">Microsoft's admin centres download the same page files (scripts, styles, fonts) for every tenant. With this on, one encrypted copy is kept on this computer and every tenant's tabs use it, so they open faster after the first time. Each tenant still has its own sign-in, and nothing about any tenant is kept. If a Microsoft page misbehaves, turn it off.</p>` : ''}
             <div class="row"><label class="check flat">Flag saved passwords older than
              <select data-pwdays class="autow">${[0, 30, 60, 90, 180, 365]
              .map((d) => `<option value="${d}" ${Number(a.passwordDays) === d ? 'selected' : ''}>${d ? d + ' days' : 'Never flag them'}</option>`)
              .join('')}</select></label></div>
             <p class="hint">An old password shows as a badge in the tenant list and in the tenant's details, so you remember to change it. Passkey accounts are never flagged.</p>`
      )}
        ${sec(
        'Backups',
        'A backup is made after setup and then weekly, and the newest 6 are kept. Each holds your tenants and logins, accepted checks, Activity and settings. Every saved report is kept with them, even ones deleted since, so anything deleted by mistake or on purpose can be brought back. Backups are encrypted and only open on this computer and user account. To move to another computer, use Export everything.',
        `<div class="row"><button class="btn" data-bk-now>Back up now</button><button class="btn" data-bk-open>Open folder</button><button class="btn" data-bk-change>Change folder…</button></div>
           <p class="mono small" id="bk-dir">${esc(a.backupDir)}</p>
           <p class="muted small" id="bk-reports"></p>
           <div class="row"><button class="btn" data-bk-copy>Also copy to…</button><button class="btn small" data-bk-copy-off>Stop copying</button><span class="muted small" id="bk-copy"></span></div>
           <p class="hint">A second copy somewhere else, like OneDrive or a network folder, keeps the backups safe if this folder is deleted.</p>
           <div id="bk-list"></div>`
      )}
        ${sec(
        'Reports',
        'Older reports of a tenant can be deleted automatically when a new one is saved.',
        `<div class="row"><label class="check flat">Keep
            <select data-report-keep class="autow">${[0, 5, 10, 20, 50]
            .map((n) => `<option value="${n}" ${Number(a.reportKeep || 0) === n ? 'selected' : ''}>${n ? `the newest ${n} reports of each tenant` : 'every report'}</option>`)
            .join('')}</select></label></div>
           <div class="row"><label class="check flat">Weekly reports
            <select data-weekly-day class="autow"><option value="-1">Off</option>${WEEKDAYS.map((d, i) => `<option value="${i}" ${weekly.day === i ? 'selected' : ''}>Every ${d}</option>`).join('')}</select></label>
            <select data-weekly-mode class="autow" ${weekly.day < 0 ? 'disabled' : ''}><option value="remind" ${weekly.mode === 'remind' ? 'selected' : ''}>Remind me, with a button to run them all</option><option value="auto" ${weekly.mode === 'auto' ? 'selected' : ''}>Start them one after another when TenantHop is open</option></select></div>
           <p class="hint">On that day, or the first time TenantHop is open after it, every tenant without a report that week is due. It covers every tenant. A reminder shows on the Tenants and Overview pages. Reports only run while TenantHop is open, one after another, and each waits for you to sign in and approve MFA when it gets to that tenant.</p>
           <div class="row"><button class="btn" data-weekly-folder>${weekly.folder ? 'Change folder…' : 'Save PDFs after weekly reports…'}</button>${weekly.folder ? `<button class="btn" data-weekly-folder-clear>Stop saving PDFs</button>` : ''}</div>
           ${weekly.folder ? `<p class="mono small">${esc(weekly.folder)}</p>` : ''}
           <p class="hint">After a weekly run, the client security overview and each client's summary PDF are saved here, in a folder named with the date.</p>
           <div class="row"><label class="check flat"><input type="checkbox" data-notify ${a.notifications !== false ? 'checked' : ''} /><span>Desktop notifications</span></label></div>
           <p class="hint">A notification when a report finds a change to check today (a new Global Admin, forwarding outside), when weekly reports are done, and when several reports finish while TenantHop is in the background. Click one to go to the tenant.</p>`
      )}
        ${sec(
        'Your company',
        'Shown on the summary PDFs you send to clients, and on the overview PDF.',
        `<div class="row"><label class="flat grow">Name <input data-brand-name maxlength="80" value="${esc((a.brand && a.brand.name) || '')}" placeholder="Your company name" /></label></div>
           <div class="row brand-row">${a.brand && a.brand.logo ? `<img class="brand-logo" src="${esc(a.brand.logo)}" alt="Your logo" />` : ''}<button class="btn" data-brand-logo>${a.brand && a.brand.logo ? 'Change logo…' : 'Add a logo…'}</button>${a.brand && a.brand.logo ? '<button class="btn" data-brand-logo-clear>Remove logo</button>' : ''}</div>
           <p class="hint">PNG or JPEG, up to 300 KB. It goes in the top right of the client summary.</p>`
      )}
        ${sec(
        'Import and export',
        'Import accepts TenantHop exports, Bitwarden exports (.json or .csv) and CSV files with columns such as name, email, password, domain, tags and notes. Tenants already saved are skipped.',
        `<div class="row">
            <button class="btn primary" data-export-full>Export everything…</button>
            <button class="btn" data-import>Import…</button>
          </div>
          <p class="hint"><b>Export everything</b> saves one password-protected file with all of TenantHop: tenants and their logins (including the bin), accepted checks, Activity, every saved report, your settings and prices. To move computer or reinstall Windows, export everything, then install TenantHop on the new one and import the file. Import never overwrites anything that's already there.</p>
          <div class="row">
            <button class="btn" data-export-enc>Export tenants only (encrypted)…</button>
            <button class="btn" data-export-csv>Export tenants as a spreadsheet (CSV)…</button>
          </div>
          <p class="hint">Tenants only: names, domains, logins, tags and notes, for moving tenants to another TenantHop or a password manager.</p>`
      )}
        ${sec(
        'Updates',
        '',
        `<p>TenantHop ${esc(a.version)}${a.update ? `. Version ${esc(a.update.version)} is available.` : ''}</p>
           <p class="muted small" data-last-check>${lastCheckText()}</p>
           <div class="row"><label class="check flat"><input type="checkbox" data-upd ${a.checkUpdates ? 'checked' : ''} /> Check for new versions automatically</label></div>
           <div class="row">${a.update ? `<button class="btn small primary" data-upd-install>${a.update.canInstall ? `Update now to ${esc(a.update.version)}` : `Download ${esc(a.update.version)}`}</button>` : ''}<button class="btn small" data-upd-now>Check now</button><button class="btn small" data-changelog>What's new</button><button class="btn small" data-datacheck title="Make sure your tenants, logins, reports and backups still open">Check saved data…</button></div>
           <p class="hint">After an update, TenantHop checks your saved data still opens and shows the result with What's new.</p>`
      )}
        ${sec(
        'Privacy',
        'Everything stays on this computer.',
        `<p class="muted">TenantHop only connects to Microsoft's sign-in and admin pages, Microsoft Graph and Exchange Online when you run a report, public DNS for mail checks, Microsoft's public tenant lookup when you use Look up, and, if update checks are on, GitHub's public release list.</p>
           <p class="mono small">Data folder: ${esc(a.dataDir)}</p>`
      )}
      </div>`;
  wireBackupSection(el);

  $$('[data-theme]', el).forEach((b) => (b.onclick = () => setTheme(b.dataset.theme)));
  $$('[data-text-size]', el).forEach(
    (b) =>
      (b.onclick = async () => {
        try {
          state.app.textSize = await call('settings:textSize', Number(b.dataset.textSize));
          $$('[data-text-size]', el).forEach((x) => x.classList.toggle('on', x === b));
          lastBounds = '';
          sendBounds();
        } catch (ex) {
          showError(ex);
        }
      })
  );

  const pwSet = $('[data-pw-set]', el);
  if (pwSet)
    pwSet.onclick = async () => {
      const pw = await passwordBox({ title: 'Set an app password', text: 'TenantHop will ask for this every time it opens. If you forget it, your saved logins cannot be recovered.', label: 'New app password', confirm: true, min: 8, okLabel: 'Set password' });
      if (pw === null) return;
      try {
        state.app = await call('security:setPassword', { newPassword: pw });
        toast('App password set.');
        $('#btn-lock').hidden = false;
        renderPage();
      } catch (ex) {
        showError(ex);
      }
    };
  const pwChange = $('[data-pw-change]', el);
  if (pwChange)
    pwChange.onclick = async () => {
      const current = await passwordBox({ title: 'Change app password', label: 'Current app password', okLabel: 'Next' });
      if (current === null) return;
      const pw = await passwordBox({ title: 'Change app password', label: 'New app password', confirm: true, min: 8, okLabel: 'Change password' });
      if (pw === null) return;
      try {
        state.app = await call('security:setPassword', { newPassword: pw, currentPassword: current });
        toast('App password changed.');
      } catch (ex) {
        showError(ex);
      }
    };
  const pwRemove = $('[data-pw-remove]', el);
  if (pwRemove)
    pwRemove.onclick = async () => {
      const current = await passwordBox({ title: 'Stop asking for a password', text: 'Your logins stay encrypted and locked to this user account.', label: 'Current app password', okLabel: 'Remove password' });
      if (current === null) return;
      try {
        state.app = await call('security:setPassword', { newPassword: null, currentPassword: current });
        $('#btn-lock').hidden = true;
        toast('App password removed.');
        renderPage();
      } catch (ex) {
        showError(ex);
      }
    };
  const saveWeekly = async () => {
    const day = Number($('[data-weekly-day]', el).value);
    const mode = $('[data-weekly-mode]', el).value;
    $('[data-weekly-mode]', el).disabled = day < 0;
    try {
      state.app.weekly = await call('settings:weekly', { day, mode });
      if (state.app.weekly.day >= 0) weeklyAuto();
    } catch (ex) {
      showError(ex);
    }
  };
  $('[data-weekly-day]', el).onchange = saveWeekly;
  $('[data-notify]', el).onchange = async (e) => {
    try {
      state.app.notifications = await call('settings:notifications', e.target.checked);
    } catch (ex) {
      showError(ex);
    }
  };
  $('[data-start-page]', el).onchange = (e) => (startPage(e.target.value), toast('Saved.'));
  const ss = $('[data-start-show]', el);
  if (ss)
    ss.onclick = () => {
      try {
        localStorage.removeItem('tenanthop.startDone');
      } catch {
        /* ignore */
      }
      toast('It shows on the Tenants page until every step is done.');
      renderPage();
    };
  const wf = async (clear) => {
    try {
      state.app.weekly = await call('settings:weeklyFolder', clear);
      renderPage();
    } catch (ex) {
      showError(ex);
    }
  };
  $('[data-weekly-folder]', el).onclick = () => wf(false);
  const wfc = $('[data-weekly-folder-clear]', el);
  if (wfc) wfc.onclick = () => wf(true);
  const bn = $('[data-brand-name]', el);
  bn.onchange = async () => {
    try {
      state.app.brand = { ...(state.app.brand || {}), ...(await call('settings:brandName', bn.value)) };
      toast('Saved.');
    } catch (ex) {
      showError(ex);
    }
  };
  const logo = async (clear) => {
    try {
      state.app.brand = { ...(state.app.brand || {}), ...(await call('settings:brandLogo', clear)) };
      renderPage();
    } catch (ex) {
      showError(ex);
    }
  };
  $('[data-brand-logo]', el).onclick = () => logo(false);
  const lc = $('[data-brand-logo-clear]', el);
  if (lc) lc.onclick = () => logo(true);
  $('[data-weekly-mode]', el).onchange = saveWeekly;
  $('[data-report-keep]', el).onchange = async (e) => {
    const sel = e.target;
    const n = Number(sel.value);
    if (n) {
      const over = new Map();
      for (const r of state.reports) over.set(r.tenantId, (over.get(r.tenantId) || 0) + 1);
      const toGo = [...over.values()].reduce((sum, c) => sum + Math.max(0, c - n), 0);
      if (toGo && !(await confirmBox('Delete older reports?', `${toGo} older report${toGo === 1 ? '' : 's'} will be deleted now, keeping the newest ${n} of each tenant.`, 'Delete older reports', true))) {
        sel.value = String(state.app.reportKeep || 0);
        return;
      }
    }
    try {
      const r = await call('settings:reportKeep', n);
      state.app.reportKeep = r.keep;
      await loadReports();
      if (r.removed) toast(`${r.removed} older report${r.removed === 1 ? '' : 's'} deleted.`);
    } catch (ex) {
      showError(ex);
      sel.value = String(state.app.reportKeep || 0);
    }
  };
  const autoLock = $('[data-autolock]', el);
  if (autoLock)
    autoLock.onchange = async () => {
      try {
        state.app.autoLockMinutes = await call('settings:autoLock', Number(autoLock.value));
      } catch (ex) {
        showError(ex);
        autoLock.value = String(state.app.autoLockMinutes);
      }
    };
  $('[data-pwdays]', el).onchange = async (e) => {
    try {
      state.app.passwordDays = await call('settings:passwordDays', Number(e.target.value));
    } catch (ex) {
      showError(ex);
    }
  };
  const pcSize = async () => {
    const box = $('[data-pagecache-size]', el);
    if (!box) return;
    try {
      const st = await call('pagecache:stats');
      box.textContent = st.files ? `${(st.bytes / 1048576).toFixed(st.bytes < 10485760 ? 1 : 0)} MB, ${st.files} files${st.hits ? `, used ${st.hits} times since TenantHop opened` : ''}` : 'Empty';
    } catch {
      box.textContent = '';
    }
  };
  pcSize();
  if ($('[data-pagecache]', el)) $('[data-pagecache]', el).onchange = async (e) => {
    try {
      state.app.pageCache = await call('settings:pageCache', e.target.checked);
    } catch (ex) {
      showError(ex);
    }
  };
  if ($('[data-pagecache-clear]', el)) $('[data-pagecache-clear]', el).onclick = async () => {
    try {
      await call('pagecache:clear');
      toast('Shared page files cleared.');
      pcSize();
    } catch (ex) {
      showError(ex);
    }
  };
  $('[data-idle]', el).onchange = async (e) => {
    try {
      state.app.idleCloseHours = await call('settings:idleClose', Number(e.target.value));
    } catch (ex) {
      showError(ex);
    }
  };
  $('[data-upd]', el).onchange = async (e) => {
    try {
      state.app.checkUpdates = await call('settings:checkUpdates', e.target.checked);
    } catch (ex) {
      showError(ex);
    }
  };
  $('[data-changelog]', el).onclick = showChangelog;
  $('[data-datacheck]', el).onclick = showDataCheck;
  $('[data-upd-now]', el).onclick = checkUpdatesNow;
  const inst = $('[data-upd-install]', el);
  if (inst)
    inst.onclick = () => {
      inst.disabled = true;
      $('#update-get').click(); // the same as Update now in the status bar, with its progress
    };
  $('[data-import]', el).onclick = importFlow;
  $('[data-export-enc]', el).onclick = exportEncrypted;
  $('[data-export-full]', el).onclick = exportFull;
  $('[data-export-csv]', el).onclick = exportCSV;
}

function lastCheckText() {
  const c = state.app && state.app.lastUpdateCheck;
  if (!c) return 'Not checked yet since TenantHop opened.';
  return c.ok
    ? `Last checked ${fmtWhen(c.at).replace(/^Today /, 'today at ')}.`
    : `Couldn't reach GitHub at ${fmtTime(c.at)}. TenantHop will try again in a few minutes.`;
}
api.on('app:update-check', (c) => {
  if (!state.app) return;
  state.app.lastUpdateCheck = c;
  const el = $('[data-last-check]');
  if (el) el.textContent = lastCheckText();
});

async function checkUpdatesNow() {
  try {
    const u = await call('app:checkUpdates');
    state.app.update = u;
    renderUpdate();
    toast(u ? `Version ${u.version} is available.` : "You're on the latest version.");
    if (state.page === 'settings' && !state.activeTabId) renderPage();
  } catch (ex) {
    showError(ex);
  }
}

async function exportEncrypted() {
  const pw = await passwordBox({ title: 'Encrypted export', text: 'Choose a password for the export file. You will need it to import the file later.', label: 'Export password', confirm: true, min: 8, okLabel: 'Choose where to save' });
  if (pw === null) return;
  try {
    const file = await call('data:exportEncrypted', pw);
    if (file) toast('Encrypted export saved.');
  } catch (ex) {
    showError(ex);
  }
}

// The window's own small choices (last Overview tab, start page and so on), for the full export.
function localPrefs() {
  const out = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('tenanthop.')) out[k] = localStorage.getItem(k);
    }
  } catch {
    /* storage not available */
  }
  return out;
}

async function exportFull() {
  const parts = await choicesBox({
    title: 'Export',
    text: 'Untick anything you don\'t want in the file.',
    items: [
      { key: 'tenants', label: 'Tenants and their logins', hint: 'Including tenants in the bin.' },
      { key: 'accepted', label: 'Accepted checks' },
      { key: 'activity', label: 'Activity' },
      { key: 'reports', label: 'Saved reports', hint: 'Can make the file large.' },
      { key: 'settings', label: 'Settings', hint: 'Prices, your company name and logo, weekly reports, folders and the rest.' },
    ],
    okLabel: 'Next',
  });
  if (!parts) return;
  const pw = await passwordBox({
    title: 'Export everything',
    text: 'Everything in TenantHop goes into one file: tenants and their logins, accepted checks, Activity, every saved report and your settings. Choose a password for it; you will need it to import the file. Keep the file somewhere safe.',
    label: 'Export password',
    confirm: true,
    min: 8,
    okLabel: 'Choose where to save',
  });
  if (pw === null) return;
  toast('Saving everything…', { ms: 60000 });
  try {
    const r = await call('data:exportFull', { password: pw, prefs: parts.settings ? localPrefs() : {}, parts });
    if (r) {
      const mb = r.bytes / 1048576;
      toast(`Everything saved, with ${plural(r.reports, 'report')} (${mb < 1 ? '<1' : Math.round(mb)} MB).`, { ms: 9000 });
    } else toast('Not saved.');
  } catch (ex) {
    showError(ex);
  }
}

async function exportCSV() {
  const ok = await confirmBox(
    'Export as spreadsheet?',
    'The CSV file is not encrypted. Anyone who opens it can read every password. Delete it as soon as you no longer need it.<br /><br />It has one account per tenant (the main one). An encrypted export keeps every account.',
    'Export unencrypted',
    true
  );
  if (!ok) return;
  try {
    const file = await call('data:exportCSV');
    if (file) toast('Spreadsheet saved. Delete it when you are done with it.');
  } catch (ex) {
    showError(ex);
  }
}

async function importFlow() {
  let picked;
  try {
    picked = await call('data:pickImport');
  } catch (ex) {
    return showError(ex);
  }
  if (!picked) return;
  if (picked.format === 'unknown') return showError(new Error('UNKNOWN_FORMAT'));
  if (picked.format === 'encrypted' || picked.format === 'full') {
    let result = null;
    const full = picked.format === 'full';
    const password = await passwordBox({
      title: full ? 'Import everything' : 'Import encrypted export',
      text: full
        ? `${esc(picked.file)} is a full export. Enter the password it was saved with. Tenants, reports, Activity and settings are added; anything already here stays as it is. A backup is made first.`
        : `Enter the password that was used when ${esc(picked.file)} was exported.`,
      label: 'Export password',
      okLabel: 'Import',
      check: async (pw) => {
        result = await call('data:import', { password: pw });
      },
    });
    if (password === null) return;
    return importDone(result);
  }
  try {
    importDone(await call('data:import', {}));
  } catch (ex) {
    showError(ex);
  }
}

async function importDone(r) {
  if (!r) return;
  if (r.full) {
    try {
      for (const [k, v] of Object.entries(r.prefs || {})) localStorage.setItem(k, v);
    } catch {
      /* storage not available */
    }
    state.app = await call('app:state');
    await loadTenants();
    await loadReports().catch(() => {});
    renderAll();
    const parts = [
      `${plural(r.added, 'tenant')} added`,
      r.matched ? `${r.matched} already here` : '',
      `${plural(r.reports, 'report')}`,
      r.activity ? `${r.activity} Activity entries` : '',
      r.settings ? 'settings filled in' : '',
    ].filter(Boolean);
    toast(`Imported: ${parts.join(', ')}.`, { ms: 12000 });
    return;
  }
  await loadTenants();
  renderAll();
  toast(
    `Imported ${plural(r.added, 'tenant')}${r.updated ? `. Added the login to ${plural(r.updated, 'tenant')} that had none` : ''}${r.skipped ? `. Skipped ${r.skipped} already saved or without a name` : ''}.`,
    { ms: 9000 }
  );
}
