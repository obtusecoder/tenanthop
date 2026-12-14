'use strict';
// TenantHop window: Keyboard shortcuts, theme and lock, events from the rest of the app, and starting up. Loaded last.
// The window's files share one set of names; index.html loads them in order (core.js first).

// ------------------------------------------------------------ keyboard

document.addEventListener('keydown', (e) => {
  if ($('#screen-main').hidden || openModals) return;
  const k = e.key.toLowerCase();
  if (e.ctrlKey && k === 'k') {
    e.preventDefault();
    openPalette();
  } else if (e.ctrlKey && k === 'f') {
    e.preventDefault();
    if (state.activeTabId) openFind(state.activeTabId);
    else if (state.page === 'tenants' && $('#tsearch')) $('#tsearch').focus();
    else openPalette();
  } else if (e.ctrlKey && /^[1-9]$/.test(k)) {
    e.preventDefault();
    selectTabByNumber(Number(k));
  } else if (e.ctrlKey && state.activeTabId && (k === '=' || k === '+' || k === '-' || k === '0')) {
    e.preventDefault();
    call('tabs:zoom', { id: state.activeTabId, action: k === '0' ? 'reset' : k === '-' ? 'out' : 'in' }).catch(showError);
  } else if (e.key === '?' && !/^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || '') && !(e.target && e.target.isContentEditable)) {
    e.preventDefault();
    showShortcuts();
  } else if (e.key === 'F11') {
    e.preventDefault();
    call('win:fullscreen').catch(showError);
  } else if (e.ctrlKey && k === 'n') {
    e.preventDefault();
    editTenant(null);
  } else if (e.ctrlKey && k === 'w' && state.activeTabId) {
    e.preventDefault();
    call('tabs:close', state.activeTabId).catch(showError);
  } else if (e.ctrlKey && k === 'tab') {
    e.preventDefault();
    const ids = [null, ...state.tabs.map((t) => t.id)];
    const i = ids.indexOf(state.activeTabId);
    selectTab(ids[(i + (e.shiftKey ? -1 : 1) + ids.length) % ids.length]);
  }
});

// ------------------------------------------------------------ theme and lock

function renderThemeButton() {
  const t = state.app.theme;
  const b = $('#btn-theme');
  b.innerHTML = icon(t === 'light' ? 'sun' : t === 'dark' ? 'moon' : 'auto');
  b.title = `Theme: ${t === 'system' ? 'same as your computer' : t}. Click to change it`;
}

async function setTheme(theme) {
  try {
    state.app.theme = await call('settings:theme', theme);
    renderThemeButton();
    if (state.page === 'settings' && !state.activeTabId) renderPage();
  } catch (ex) {
    showError(ex);
  }
}

$('#btn-theme').onclick = () => {
  const order = ['system', 'light', 'dark'];
  setTheme(order[(order.indexOf(state.app.theme) + 1) % order.length]);
};

function lockNow() {
  call('vault:lock')
    .then((s) => {
      state.app = s;
      applyAppState();
    })
    .catch(showError);
}
$('#btn-lock').innerHTML = icon('lock');
$('#btn-lock').onclick = lockNow;

// ------------------------------------------------------------ events from main

api.on('app:locked', () => {
  // Close open dialogs properly (removing their keyboard handlers too).
  for (const close of [...modalClosers]) close(null);
  $('#modal-root').innerHTML = '';
  openModals = 0;
  state.tenants = [];
  state.deleted = [];
  state.reports = [];
  state.reportJobs = {};
  refreshState().catch(showError);
});
api.on('ui:toast', ({ kind, text }) => toast(text, { kind }));
api.on('ps:result', () => {
  if (!state.activeTabId && state.page === 'activity') renderActivity($('#page'));
});
api.on('reports:changed', async () => {
  await loadReports();
  refreshReportViews();
});
api.on('ui:tenant-action', ({ id, action, preset }) => {
  if (action === 'favourite') toggleFavourite(id);
  if (action === 'edit') editTenant(id);
  if (action === 'powershell') powerShellMenu(id);
  if (action === 'fix' && preset) powerShellMenu(id, preset);
  if (action === 'page') openTenantPage(id);
  if (action === 'delete') {
    if (state.picked.size > 1 && state.picked.has(id)) deleteTenants([...state.picked]);
    else deleteTenant(id);
  }
  if (action === 'mailcheck') checkTenantMail(id);
});
api.on('backups:changed', () => {
  if (state.page === 'settings' && !state.activeTabId) renderBackupList();
});
api.on('report:progress', onReportProgress);

// Microsoft said the saved password is wrong: offer to save the new one and sign in again.
let pwPromptOpen = false;
api.on('tabs:password-rejected', async (p) => {
  if (pwPromptOpen) return;
  pwPromptOpen = true;
  try {
    const who = p.email || p.accountLabel || 'this account';
    const done = await modal(
      `<form autocomplete="off" novalidate><h2>Password changed?</h2>
          <p>Microsoft didn't accept the saved password for <b>${esc(who)}</b> at ${esc(p.name)}. TenantHop has stopped typing it, so the account won't be locked out.</p>
          <p class="muted">If the password was changed, type the new one. TenantHop saves it and signs in again.</p>
          <label>New password
            <div class="inline-row"><input type="password" name="pw" />
            <button type="button" class="btn" data-reveal>Show</button></div></label>
          <p class="error" data-err></p>
          <div class="modal-actions"><button type="button" class="btn" data-cancel>Not now</button>
          <button class="btn primary">Save and sign in again</button></div></form>`,
      (root, close) => {
        const form = $('form', root);
        $('[data-reveal]', root).onclick = (e) => {
          const showing = form.elements.pw.type === 'password';
          form.elements.pw.type = showing ? 'text' : 'password';
          e.currentTarget.textContent = showing ? 'Hide' : 'Show';
        };
        form.onsubmit = async (e) => {
          e.preventDefault();
          const pw = form.elements.pw.value;
          if (!pw) return ($('[data-err]', root).textContent = 'Type the new password, or choose Not now.');
          try {
            await call('tenants:setPassword', { tenantId: p.tenantId, accountId: p.accountId, password: pw, tabId: p.tabId });
            close(true);
          } catch (ex) {
            $('[data-err]', root).textContent = friendly(ex);
          }
        };
      }
    );
    if (done) {
      await loadTenants();
      renderAll();
      toast('New password saved. Signing in again.');
    }
  } finally {
    pwPromptOpen = false;
  }
});

function renderAll() {
  renderTabs();
  if (!state.activeTabId) renderPage();
  renderStatus();
}

refreshState().catch((ex) => {
  document.body.textContent = friendly(ex);
});
