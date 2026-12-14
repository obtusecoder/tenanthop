'use strict';
// TenantHop window: Tenant tabs, the toolbar above them, find on page, and the right side of the status bar.
// The window's files share one set of names; index.html loads them in order (core.js first).

// ------------------------------------------------------------ tabs

function activeTab() {
  return state.tabs.find((t) => t.id === state.activeTabId) || null;
}

const PAGE_TITLES = { tenants: 'All tenants', overview: 'Overview', reports: 'Reports', mail: 'Mail check', activity: 'Activity', settings: 'Settings', bin: 'Recycle bin' };

function renderTabs() {
  const strip = $('#tabstrip');
  strip.innerHTML =
    `<div class="tab home${state.activeTabId ? '' : ' on'}" data-tab="" role="tab">${pageTitle()}</div>` +
    state.tabs
      .map(
        (t) => `<div class="tab${t.id === state.activeTabId ? ' on' : ''}" data-tab="${esc(t.id)}" role="tab" title="${esc(t.name)}${t.accountLabel ? ` (${esc(t.accountLabel)})` : ''}${t.pageTitle ? ': ' + esc(t.pageTitle) : ''}">
            ${t.loading ? '<span class="spinner"></span>' : `<span class="bar" data-colour="${esc(t.name)}"></span>`}
            <span class="label">${esc(t.name)}${t.accountLabel ? ` <span class="sub acc">${esc(t.accountLabel)}</span>` : ''}${t.isChild ? ` <span class="sub">${esc(subTitle(t))}</span>` : ''}</span>
            <button class="icon-btn x" data-close="${esc(t.id)}" title="Close the tab (Ctrl+W). Closing a tenant's last tab signs it out">${icon('close')}</button>
          </div>`
      )
      .join('');
  paint(strip);
  $$('.menu button').forEach((b) => b.classList.toggle('on', !state.activeTabId && b.dataset.go === state.page));

  const t = activeTab();
  $('#toolbar').hidden = !t;
  $('#edge').hidden = !t;
  $('#signin-hint').hidden = !(t && t.onSignInPage && !t.covered);
  $('#signin-hint').textContent =
    t && t.passkey
      ? 'Sign in with your passkey: choose it when Windows asks, or use your phone or security key. If Microsoft asks for a password, choose "Other ways to sign in" and pick the face, fingerprint, PIN or security key option.'
      : 'Complete the sign-in on the page below: approve on your phone or type the code.';
  if (t) {
    $('#edge').style.setProperty('--t', tenantColour(t.name));
    $('[data-nav=back]').disabled = !t.canBack;
    $('[data-nav=forward]').disabled = !t.canForward;
    $('#addr-who').innerHTML = `${markEl(t.name)}${esc(t.name)}${t.accountLabel ? ` <span class="sub">${esc(t.accountLabel)}</span>` : ''}`;
    paint($('#addr-who'));
    $('#address').textContent = t.url.replace(/^https:\/\//, '');
    $('#address').title = t.url;
    const tenant = tenantById(t.tenantId);
    const acc = accountOf(tenant, t.accountId);
    $('#tb-copy-pw').disabled = !acc || !acc.hasPassword;
    $('#tb-copy-pw').title = acc && acc.hasPassword ? 'Copy the password of the account signed in here (cleared from the clipboard after 30 seconds)' : 'No password is saved for this account';
    $('#tb-copy-email').disabled = !acc || !acc.email;
    $('#tb-notes').disabled = !tenant || !tenant.notes;
    $('#tb-notes').title = tenant && tenant.notes ? "Show or hide this tenant's notes" : 'No notes for this tenant yet. Add them with Edit';
    $('#tb-signin').disabled = !acc || !acc.email || t.covered;
    $('#tb-zoom').hidden = t.zoomPercent === 100;
    $('#tb-zoom').textContent = `${t.zoomPercent}%`;
  }
  if (state.findTabId && state.findTabId !== state.activeTabId) closeFind();
  renderNotes();
  renderStatus();
}

// Short name for a ↗ tab: the admin centre it shows, from its address.
function subTitle(t) {
  const host = (() => {
    try {
      return new URL(t.url).hostname;
    } catch {
      return '';
    }
  })();
  const known = [
    ['exchange', 'Exchange'],
    ['entra', 'Entra'],
    ['intune', 'Intune'],
    ['security', 'Defender'],
    ['purview', 'Purview'],
    ['teams', 'Teams'],
    ['sharepoint', 'SharePoint'],
    ['portal.azure', 'Azure'],
  ];
  const hit = known.find(([k]) => host.includes(k));
  return hit ? hit[1] : t.pageTitle ? t.pageTitle.slice(0, 24) : '↗';
}

// Notes open with the toggle button; a tenant with "Keep open" ticked shows them whenever its tab is in front.
function notesShown(tenant) {
  if (!tenant || !tenant.notes) return false;
  return tenant.pinNotes ? state.notesHiddenFor !== tenant.id : state.notesOpen;
}

function renderNotes() {
  const t = activeTab();
  const tenant = t && tenantById(t.tenantId);
  if (state.notesHiddenFor && (!tenant || tenant.id !== state.notesHiddenFor)) state.notesHiddenFor = null; // hidden until you switch away
  const showIt = notesShown(tenant);
  $('#notes-panel').hidden = !showIt;
  $('#tb-notes').classList.toggle('on', showIt);
  if (showIt) {
    $('#notes-body').textContent = tenant.notes;
    const pin = $('#notes-pin');
    pin.classList.toggle('on', !!tenant.pinNotes);
    pin.title = tenant.pinNotes ? "Stop opening these notes with this tenant's tab" : "Open these notes whenever this tenant's tab is in front";
    pin.textContent = tenant.pinNotes ? 'Kept open' : 'Keep open';
  }
}

function setNotesOpen(open) {
  const t = activeTab();
  const tenant = t && tenantById(t.tenantId);
  if (tenant && tenant.pinNotes) state.notesHiddenFor = open ? null : tenant.id;
  else state.notesOpen = open;
  renderNotes();
}

$('#tabstrip').addEventListener('click', (e) => {
  const closeBtn = e.target.closest('[data-close]');
  if (closeBtn) {
    e.stopPropagation();
    call('tabs:close', closeBtn.dataset.close).catch(showError);
    return;
  }
  const tab = e.target.closest('[data-tab]');
  if (tab) selectTab(tab.dataset.tab || null);
});
$('#tabstrip').addEventListener('auxclick', (e) => {
  const tab = e.target.closest('[data-tab]');
  if (e.button === 1 && tab && tab.dataset.tab) call('tabs:close', tab.dataset.tab).catch(showError);
});

function selectTab(id) {
  call('tabs:select', id).catch(showError);
}

function selectTabByNumber(n) {
  const ids = [null, ...state.tabs.map((t) => t.id)];
  if (n === 9) return selectTab(ids[ids.length - 1]);
  if (n - 1 < ids.length) selectTab(ids[n - 1]);
}

$$('[data-nav]').forEach((b) => {
  b.innerHTML = icon(b.dataset.nav);
  b.onclick = () => state.activeTabId && call('tabs:nav', { id: state.activeTabId, action: b.dataset.nav }).catch(showError);
});
$$('[data-icon]').forEach((s) => (s.innerHTML = icon(s.dataset.icon)));
$('#tb-copy-email').innerHTML = icon('mail');
$('#tb-copy-pw').innerHTML = icon('key');
$('#tb-notes').innerHTML = icon('note');
$('#tb-fullscreen').innerHTML = icon('expand');
$('#tb-copy-email').onclick = () => activeTab() && copyField(activeTab().tenantId, 'email', activeTab().accountId);
$('#tb-copy-pw').onclick = () => activeTab() && copyField(activeTab().tenantId, 'password', activeTab().accountId);
$('#tb-fullscreen').onclick = () => call('win:fullscreen').catch(showError);
$('#tb-zoom').onclick = () => state.activeTabId && call('tabs:zoom', { id: state.activeTabId, action: 'reset' }).catch(showError);
$('#tb-signin').onclick = async () => {
  const t = activeTab();
  if (!t) return;
  const ok = await confirmBox(
    'Sign in again?',
    t.passkey
      ? `This signs ${esc(t.name)}${t.accountLabel ? ` (${esc(t.accountLabel)})` : ''} out completely, including its other tabs, and starts a fresh sign-in with the saved email. You'll need your passkey again.`
      : `This signs ${esc(t.name)}${t.accountLabel ? ` (${esc(t.accountLabel)})` : ''} out completely, including its other tabs, and signs back in with the saved email and password. You'll need to do the 2FA step again.`,
    'Sign in again'
  );
  if (ok) call('tabs:signInAgain', t.id).catch(showError);
};
$('#tb-portals').onclick = (e) => {
  if (!state.activeTabId) return;
  const r = e.currentTarget.getBoundingClientRect();
  call('tabs:portals', { id: state.activeTabId, x: r.left, y: r.bottom + 2 }).catch(showError);
};
$('#tb-notes').onclick = () => {
  const t = activeTab();
  setNotesOpen(!notesShown(t && tenantById(t.tenantId)));
};
$('#notes-close').innerHTML = icon('close');
$('#notes-close').onclick = () => setNotesOpen(false);
$('#notes-pin').onclick = async () => {
  const t = activeTab();
  const tenant = t && tenantById(t.tenantId);
  if (!tenant) return;
  try {
    await call('tenants:update', { id: tenant.id, data: { pinNotes: !tenant.pinNotes } });
    await loadTenants();
    state.notesOpen = true; // stays open after un-pinning, until you close it
    renderNotes();
  } catch (ex) {
    showError(ex);
  }
};

// ---- find on page
const findInput = $('#find-input');
function openFind(tabId) {
  state.findTabId = tabId;
  $('#find-bar').hidden = false;
  findInput.focus();
  findInput.select();
  if (findInput.value) runFind(true, true);
}
function closeFind() {
  if (state.findTabId) call('tabs:stopFind', state.findTabId).catch(() => {});
  state.findTabId = null;
  $('#find-bar').hidden = true;
  $('#find-count').textContent = '';
}
function runFind(newSearch, forward = true) {
  if (!state.findTabId) return;
  call('tabs:find', { id: state.findTabId, text: findInput.value, forward, newSearch }).catch(showError);
}
findInput.addEventListener('input', () => runFind(true));
findInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    runFind(false, !e.shiftKey);
  } else if (e.key === 'Escape') {
    e.preventDefault();
    closeFind();
    call('tabs:hide', false).catch(() => {}); // gives the page focus back
  }
});
$('#find-prev').innerHTML = icon('up');
$('#find-next').innerHTML = icon('down');
$('#find-close').innerHTML = icon('close');
$('#find-prev').onclick = () => runFind(false, false);
$('#find-next').onclick = () => runFind(false, true);
$('#find-close').onclick = closeFind;
api.on('ui:find', ({ tabId }) => openFind(tabId));
api.on('tabs:found', ({ tabId, active, matches }) => {
  if (tabId !== state.findTabId) return;
  $('#find-count').textContent = findInput.value ? (matches ? `${active} of ${matches}` : 'No matches') : '';
});

api.on('tabs:changed', ({ tabs, activeTabId }) => {
  const cameHome = !activeTabId && state.activeTabId;
  // A tenant opened from somewhere else (right-click menu, Ctrl+K): refresh "Last opened".
  const before = new Set(state.tabs.map((x) => x.tenantId));
  if (tabs.some((x) => !before.has(x.tenantId))) {
    loadTenants()
      .then(() => {
        if (!state.activeTabId && state.page === 'tenants') renderTable();
      })
      .catch(() => {});
  }
  state.tabs = tabs;
  state.activeTabId = activeTabId;
  renderTabs();
  const t = activeTab();
  if (t && t.covered) renderCover(t);
  else if (cameHome) renderPage();
  else if (!activeTabId && state.page === 'tenants') {
    // Only redraw the table when a tenant's status actually changed (not on every page load or title change).
    const sig = statusSignature();
    if (sig !== state.statusSig) renderTable();
  }
  if (!t || !t.covered) state.coverFor = null;
});

// Shown instead of the page while TenantHop types the email and password.
function renderCover(t) {
  if (state.coverFor === t.id) return;
  state.coverFor = t.id;
  const el = $('#page');
  el.innerHTML = t.passkey
    ? `
      <div class="cover">
        <div class="spinner big"></div>
        <h2>Signing in to ${esc(t.name)}${t.accountLabel ? ` as ${esc(t.accountLabel)}` : ''}</h2>
        <p>Entering the email. This account uses a passkey, so no password is typed.</p>
        <ol class="steps">
          <li>When Windows asks, choose your passkey: Windows Hello (face, fingerprint or PIN), your phone, or a security key.</li>
          <li>If Microsoft shows a password box instead, choose <b>Other ways to sign in</b>, then the face, fingerprint, PIN or security key option.</li>
          <li>Using your phone? Scan the QR code Windows shows with the phone that holds the passkey.</li>
        </ol>
        <button class="btn" data-uncover>Show the page now</button>
      </div>`
    : `
      <div class="cover">
        <div class="spinner big"></div>
        <h2>Signing in to ${esc(t.name)}${t.accountLabel ? ` as ${esc(t.accountLabel)}` : ''}</h2>
        <p>Entering the email and password. The page appears when it's time for your 2FA.</p>
        <button class="btn" data-uncover>Show the page now</button>
      </div>`;
  $('[data-uncover]', el).onclick = () => call('tabs:uncover', t.id).catch(showError);
}

// Tell the main process exactly where tenant pages should be drawn.
// Where the Microsoft page goes. Sent once a frame at most, and only when it moved or resized.
let boundsFrame = 0;
let lastBounds = '';
function sendBounds() {
  if (boundsFrame) return;
  boundsFrame = requestAnimationFrame(() => {
    boundsFrame = 0;
    const r = $('#view-host').getBoundingClientRect();
    const b = { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) };
    const key = `${b.x},${b.y},${b.width},${b.height}`;
    if (key === lastBounds) return;
    lastBounds = key;
    call('tabs:bounds', b).catch(() => {});
  });
}
new ResizeObserver(sendBounds).observe($('#view-host'));
window.addEventListener('resize', sendBounds);

// ------------------------------------------------------------ status bar (right side)

function renderStatus() {
  const box = $('#status-right');
  if (!state.app || state.app.stage !== 'ready') return (box.innerHTML = '');
  const t = activeTab();
  const segs = [];
  if (t) {
    const tenant = tenantById(t.tenantId);
    if (tenant) {
      const main = t.isChild ? tabForTenant(tenant.id, t.accountId) || t : t;
      const st = tabStatus(main, tenant);
      const acc = accountOf(tenant, t.accountId);
      const text = st.key === 'live' && acc && acc.email ? `Signed in as ${acc.email}` : st.text;
      segs.push(`<span class="dot ${st.key}"></span>${esc(text)}`);
      if (tenant.tenantId) segs.push(`Tenant ID ${esc(tenant.tenantId)}`);
    }
    if (state.app.idleCloseHours) segs.push(`Closes after ${state.app.idleCloseHours} h unused`);
  } else {
    const n = state.tenants.length;
    segs.push(`${n} tenant${n === 1 ? '' : 's'}`);
    const open = new Set(state.tabs.map((x) => x.tenantId)).size;
    if (open) segs.push(`${open} open`);
  }
  const jobs = Object.values(state.reportJobs);
  if (jobs.length === 1) segs.unshift(`<span class="spinner"></span>Report for ${esc(jobs[0].name)}: ${esc(jobs[0].step || 'starting')}`);
  else if (jobs.length > 1) segs.unshift(`<span class="spinner"></span>${jobs.length} reports running`);
  box.innerHTML = segs.map((s) => `<span class="seg">${s}</span>`).join('');
}
