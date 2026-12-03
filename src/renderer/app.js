'use strict';
// TenantHop window: tenant table, details panel, tabs, Ctrl+K palette, pages and dialogs.
// It talks to the rest of the app only through window.tenanthop (see preload.js).

(() => {
  const api = window.tenanthop;
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

  // ------------------------------------------------------------ helpers

  const MESSAGES = {
    NAME_REQUIRED: 'Enter a tenant name.',
    WRONG_PASSWORD: 'That password is not right.',
    PASSWORD_REQUIRED: 'A password is needed.',
    APP_PASSWORD_SHORT: 'The app password must be at least 8 characters.',
    EXPORT_PASSWORD_SHORT: 'The export password must be at least 8 characters.',
    OS_KEY_MISMATCH: "Your saved logins can't be opened with this computer's protection.",
    BACKUP_OTHER_COMPUTER: 'That backup was made on another computer or user account, so it cannot be opened here. Use an encrypted export to move logins between computers.',
    CORRUPT_DATA: 'The file is damaged or is not a TenantHop file.',
    DECRYPT_FAILED: 'The file could not be decrypted.',
    UNKNOWN_FORMAT: 'This file is not a TenantHop export or a CSV spreadsheet.',
    CSV_NO_HEADER: 'The spreadsheet needs a header row with at least a "name" or "email" column.',
    NOTHING_TO_COPY: 'There is nothing saved in that field.',
    FOLDER_NOT_WRITABLE: 'TenantHop cannot save files in that folder.',
    FILE_TOO_BIG: 'That file is too big to import.',
    LOCKED: 'TenantHop is locked.',
    NOT_FOUND: 'That tenant no longer exists.',
    BAD_DOMAIN: 'Enter a domain such as contoso.com or contoso.onmicrosoft.com.',
    LOOKUP_FAILED: "Couldn't reach Microsoft to look up the tenant. Check your internet connection.",
    UPDATE_DOWNLOAD_FAILED: "The update didn't download completely. Check your internet connection and try again.",
    UPDATE_CHECKSUM_FAILED: "The downloaded update didn't match GitHub's fingerprint for it, so it wasn't installed. Try again later.",
    UPDATE_INSTALL_FAILED: "The update couldn't be installed. You can download it from the Releases page instead.",
    NO_UPDATE: 'There is no update to install.',
    UPDATE_CHECK_FAILED: "Couldn't reach GitHub to check for updates. Check your internet connection and try again.",
    MAILCHECK_NO_DOMAINS: 'Type at least one domain or email address.',
    MAILCHECK_NO_TENANT_DOMAINS: 'This tenant has no domain saved. Add one with Edit, or run a report to check all its domains.',
    MAILCHECK_TOO_MANY: 'Check up to 30 domains at a time.',
    REPORT_TAB_CLOSED: 'The tenant tab was closed before sign-in finished, so the report was stopped.',
    REPORT_SIGNIN_TIMEOUT: 'Signing in for the report took too long. Try again.',
    REPORT_SIGNIN_CANCELLED: 'The report was cancelled.',
    REPORT_CANCELLED: 'The report was cancelled.',
    REPORT_SIGNIN_FAILED: "Microsoft didn't accept the sign-in for the report.",
    REPORT_SIGNIN_REFUSED: 'Microsoft refused the sign-in for the report.',
    REPORT_MISSING: "That report can't be opened. It is missing, or was made before a backup was restored.",
    REPORT_FAILED: "The report couldn't be made.",
  };

  class AppError extends Error {}

  async function call(name, arg) {
    const res = await api[name](arg);
    if (!res || !res.ok) throw new AppError(res ? res.error : 'UNKNOWN');
    return res.data;
  }

  function friendly(err) {
    const code = err && err.message ? err.message : String(err);
    return MESSAGES[code] || `Something went wrong: ${code}`;
  }

  // true when version a is higher than version b ("1.2.0" > "1.1.9")
  function isNewerVersion(a, b) {
    const pa = String(a).split('.').map(Number);
    const pb = String(b).split('.').map(Number);
    for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
    return false;
  }

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }

  function fmtDate(ms) {
    if (!ms) return '—';
    return new Date(ms).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  function fmtTime(ms) {
    return new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  }

  // "Today 14:02", "Yesterday", "1 Dec"
  function fmtWhen(ms) {
    if (!ms) return 'Never';
    const d = new Date(ms);
    const today = new Date();
    const startOf = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const days = Math.round((startOf(today) - startOf(d)) / 864e5);
    if (days === 0) return `Today ${fmtTime(ms)}`;
    if (days === 1) return 'Yesterday';
    return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(d.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}) });
  }

  // "today", "yesterday", "5 days ago", "3 weeks ago", "4 months ago"
  function fmtAgo(ms) {
    const startOf = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const days = Math.round((startOf(new Date()) - startOf(new Date(ms))) / 864e5);
    if (days <= 0) return 'today';
    if (days === 1) return 'yesterday';
    if (days < 14) return `${days} days ago`;
    if (days < 60) return `${Math.round(days / 7)} weeks ago`;
    return `${Math.round(days / 30)} months ago`;
  }

  function fmtDuration(ms) {
    if (ms == null) return '—';
    const mins = Math.round(ms / 60000);
    if (mins < 1) return 'Under a minute';
    if (mins < 60) return `${mins} min`;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m ? `${h} h ${m} min` : `${h} h`;
  }

  function daysLeft(ms) {
    return Math.max(0, Math.ceil((ms - Date.now()) / 864e5));
  }

  const ICONS = {
    back: '<path d="M15 18l-6-6 6-6"/>',
    forward: '<path d="M9 18l6-6-6-6"/>',
    reload: '<path d="M21 12a9 9 0 1 1-2.6-6.4M21 4v5h-5"/>',
    home: '<path d="M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
    auto: '<circle cx="12" cy="12" r="9"/><path d="M12 3v18"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/>',
    key: '<circle cx="7.5" cy="15.5" r="3.5"/><path d="M10 13l9-9M16 7l2 2M19 4l2 2"/>',
    mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
    note: '<path d="M6 3h9l4 4v14H6z"/><path d="M9 12h7M9 16h5"/>',
    expand: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
    up: '<path d="M18 15l-6-6-6 6"/>',
    down: '<path d="M6 9l6 6 6-6"/>',
    star: '<path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
    signin: '<path d="M10 17l5-5-5-5M15 12H3M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    tab: '<rect x="3" y="5" width="18" height="15" rx="2"/><path d="M3 9h18"/>',
    cmd: '<path d="M9 6l6 6-6 6"/>',
  };

  function icon(name) {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
  }

  // Each tenant gets a colour and initials from its name, so nothing needs setting up.
  const TENANT_COLOURS = ['#3d8bd9', '#c2603d', '#3fa37a', '#9a6fd0', '#d0a23a', '#cf5a86', '#4aa7b0', '#7f8f3a', '#5b6fd6', '#b5523f'];
  function tenantColour(name) {
    let h = 2166136261;
    for (const ch of String(name).toLowerCase()) h = Math.imul(h ^ ch.codePointAt(0), 16777619);
    return TENANT_COLOURS[Math.abs(h) % TENANT_COLOURS.length];
  }
  function initials(name) {
    const words = String(name).replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean);
    if (!words.length) return '?';
    const s = words.length > 1 ? words[0][0] + words[1][0] : words[0].slice(0, 2);
    return s.toUpperCase();
  }
  // Inline style attributes are blocked by the page's security policy, so colours are applied after rendering.
  function paint(root = document) {
    for (const el of $$('[data-colour]', root)) el.style.setProperty('--t', tenantColour(el.dataset.colour));
  }
  function markEl(name, big = false) {
    return `<span class="mark${big ? ' big' : ''}" data-colour="${esc(name)}">${esc(initials(name))}</span>`;
  }

  // ------------------------------------------------------------ state

  const state = {
    app: null,
    tenants: [],
    deleted: [],
    tabs: [],
    activeTabId: null,
    page: 'tenants', // tenants | reports | activity | settings | bin
    reports: [], // saved reports, newest first
    reportJobs: {}, // tenantId -> progress of a report being made
    reportQuery: '',
    mail: { text: '', tenantId: '', domain: '', result: null, busy: false }, // Mail check page
    query: '',
    tag: '',
    sort: { key: 'name', dir: 1 },
    selectedId: null,
    notesOpen: false,
    findTabId: null,
    portals: [],
    activityDays: 30,
  };

  // ------------------------------------------------------------ status bar messages

  let statusTimer = null;
  function toast(text, { kind = 'info', action, ms = 6000 } = {}) {
    const el = $('#status-msg');
    el.className = `status-msg${kind === 'error' ? ' error' : ''}`;
    el.textContent = text;
    if (action) {
      const b = document.createElement('button');
      b.className = 'link-btn';
      b.textContent = action.label;
      b.onclick = () => {
        el.textContent = '';
        action.run();
      };
      el.appendChild(b);
    }
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => (el.textContent = ''), ms);
  }

  function showError(err) {
    toast(friendly(err), { kind: 'error', ms: 9000 });
  }

  // ------------------------------------------------------------ dialogs

  let openModals = 0;
  const modalClosers = new Set(); // close() of every open dialog

  function setModalOpen(delta) {
    openModals = Math.max(0, openModals + delta);
    call('tabs:hide', openModals > 0).catch(() => {});
  }

  // Shows a dialog. `build(root, close)` fills it in. Resolves with whatever close() gets.
  function modal(html, build, { cls = '', top = false } = {}) {
    return new Promise((resolve) => {
      const back = document.createElement('div');
      back.className = `modal-back${top ? ' top' : ''}`;
      back.innerHTML = `<div class="modal ${cls}" role="dialog" aria-modal="true">${html}</div>`;
      $('#modal-root').appendChild(back);
      setModalOpen(1);
      let done = false;
      const close = (value) => {
        if (done) return;
        done = true;
        modalClosers.delete(close);
        back.remove();
        document.removeEventListener('keydown', onKey, true);
        setModalOpen(-1);
        resolve(value);
      };
      const onKey = (e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          close(null);
        }
      };
      document.addEventListener('keydown', onKey, true);
      modalClosers.add(close);
      back.addEventListener('mousedown', (e) => {
        if (e.target === back) close(null);
      });
      $$('[data-cancel]', back).forEach((b) => (b.onclick = () => close(null)));
      build(back, close);
      paint(back);
      const first = $('input:not([type=checkbox]), textarea, button.primary', back);
      if (first) first.focus();
    });
  }

  function confirmBox(title, body, okLabel = 'OK', danger = false) {
    return modal(
      `<h2>${esc(title)}</h2><p>${body}</p>
       <div class="modal-actions"><button class="btn" data-cancel>Cancel</button>
       <button class="btn ${danger ? 'danger' : 'primary'}" data-ok>${esc(okLabel)}</button></div>`,
      (root, close) => {
        $('[data-ok]', root).onclick = () => close(true);
        $('[data-ok]', root).focus();
      }
    ).then(Boolean);
  }

  // Asks for a password. Returns the password, or null if cancelled.
  function passwordBox({ title, text = '', label = 'Password', confirm = false, min = 0, okLabel = 'OK', check }) {
    return modal(
      `<form autocomplete="off" novalidate><h2>${esc(title)}</h2>${text ? `<p class="muted">${text}</p>` : ''}
        <label>${esc(label)}<input type="password" name="p1" /></label>
        ${confirm ? '<label>Type it again<input type="password" name="p2" /></label>' : ''}
        <p class="error" data-err></p>
        <div class="modal-actions"><button type="button" class="btn" data-cancel>Cancel</button>
        <button class="btn primary">${esc(okLabel)}</button></div></form>`,
      (root, close) => {
        const form = $('form', root);
        form.onsubmit = async (e) => {
          e.preventDefault();
          const p1 = form.elements.p1.value;
          const err = $('[data-err]', root);
          if (min && p1.length < min) return (err.textContent = `Use at least ${min} characters.`);
          if (confirm && p1 !== form.elements.p2.value) return (err.textContent = "The two passwords don't match.");
          if (check) {
            try {
              await check(p1);
            } catch (ex) {
              err.textContent = friendly(ex);
              return;
            }
          }
          close(p1);
        };
      }
    );
  }

  // ------------------------------------------------------------ screens

  function show(screen) {
    for (const s of ['setup', 'lock', 'main']) $(`#screen-${s}`).hidden = s !== screen;
    const main = screen === 'main';
    $('#menu').hidden = !main;
    $('#btn-palette').hidden = !main;
    $('#btn-theme').hidden = !main;
    $('#btn-lock').hidden = !main || !(state.app && state.app.needsPassword);
  }

  async function refreshState() {
    state.app = await call('app:state');
    applyAppState();
  }

  function applyAppState() {
    const a = state.app;
    if (a.stage === 'setup') {
      show('setup');
      const note = $('#setup-os-note');
      if (a.osProtection) {
        note.className = 'note';
        note.textContent =
          a.platform === 'win32'
            ? 'Your saved logins will be encrypted and locked to your Windows user account, so TenantHop opens without a password on this account only.'
            : 'Your saved logins will be encrypted and locked to your Linux keyring, so TenantHop opens without a password on this account only.';
        $('#setup-use-password').disabled = false;
      } else {
        note.className = 'note warn';
        note.textContent = "This computer has no system keyring TenantHop can use, so you'll need an app password to protect your logins.";
        $('#setup-use-password').checked = true;
        $('#setup-use-password').disabled = true;
      }
      $('#setup-password-fields').hidden = !$('#setup-use-password').checked;
      return;
    }
    if (a.stage === 'locked') {
      show('lock');
      $('#unlock-password-area').hidden = !a.needsPassword;
      $('#unlock-problem-area').hidden = a.needsPassword;
      $('#unlock-data-dir').textContent = a.dataDir;
      $('#unlock-btn').textContent = a.needsPassword ? 'Unlock' : 'Try again';
      $('#unlock-error').textContent = '';
      $('#unlock-pw').value = '';
      setTimeout(() => $('#unlock-pw').focus(), 50);
      return;
    }
    show('main');
    renderThemeButton();
    renderUpdate();
    maybeShowWhatsNew();
    Promise.all([loadTenants(), loadReports(), call('portals:list', null).then((p) => (state.portals = p))])
      .then(() => {
        renderAll();
        sendBounds();
      })
      .catch(showError);
  }

  // ---- setup
  $('#setup-use-password').onchange = (e) => {
    $('#setup-password-fields').hidden = !e.target.checked;
  };
  $('#setup-form').onsubmit = async (e) => {
    e.preventDefault();
    const err = $('#setup-error');
    err.textContent = '';
    let password = null;
    if ($('#setup-use-password').checked) {
      const p1 = $('#setup-pw1').value;
      if (p1.length < 8) return (err.textContent = 'The app password must be at least 8 characters.');
      if (p1 !== $('#setup-pw2').value) return (err.textContent = "The two passwords don't match.");
      password = p1;
    }
    try {
      state.app = await call('vault:create', { password });
      applyAppState();
    } catch (ex) {
      err.textContent = friendly(ex);
    }
  };

  // ---- unlock
  $('#unlock-form').onsubmit = async (e) => {
    e.preventDefault();
    const err = $('#unlock-error');
    err.textContent = '';
    const btn = $('#unlock-btn');
    btn.disabled = true;
    try {
      state.app = await call('vault:unlock', { password: $('#unlock-pw').value });
      applyAppState();
    } catch (ex) {
      err.textContent = friendly(ex);
      $('#unlock-pw').select();
    } finally {
      btn.disabled = false;
    }
  };

  // ------------------------------------------------------------ tenant data

  async function loadTenants() {
    const { active, deleted } = await call('tenants:list');
    state.tenants = active;
    state.deleted = deleted;
    if (state.selectedId && !active.some((t) => t.id === state.selectedId)) state.selectedId = null;
  }

  // Main domain first, then the others.
  function domainsOf(t) {
    return [t.domain, ...(t.otherDomains || [])].filter(Boolean);
  }

  function tenantById(id) {
    return state.tenants.find((t) => t.id === id) || null;
  }

  function allTags() {
    const set = new Map();
    for (const t of state.tenants) for (const tag of t.tags) set.set(tag.toLowerCase(), tag);
    return [...set.values()].sort((a, b) => a.localeCompare(b));
  }

  // The main tab for a tenant (not its ↗ extra tabs), if it is open.
  function tabForTenant(id) {
    return state.tabs.find((t) => t.tenantId === id && !t.isChild) || null;
  }

  // { cls, text } for the Status column, palette and status bar
  function tenantStatus(t) {
    const tab = tabForTenant(t.id);
    if (!tab) return { key: 'none', cls: 'st-none', text: 'Not open' };
    if (tab.covered) return { key: 'wait', cls: 'st-wait', text: 'Signing in' };
    if (tab.onSignInPage) return { key: 'wait', cls: 'st-wait', text: t.hasPassword ? 'Waiting for 2FA' : 'Waiting for sign-in' };
    return { key: 'live', cls: 'st-live', text: 'Signed in' };
  }

  function filtered() {
    const words = state.query.toLowerCase().split(/\s+/).filter(Boolean);
    const list = state.tenants.filter((t) => {
      if (state.tag && !t.tags.some((x) => x.toLowerCase() === state.tag.toLowerCase())) return false;
      if (!words.length) return true;
      const hay = `${t.name} ${domainsOf(t).join(' ')} ${t.email} ${t.tags.join(' ')} ${t.notes} ${t.tenantId || ''}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
    const { key, dir } = state.sort;
    const order = { live: 0, wait: 1, none: 2 };
    const val = (t) =>
      key === 'last' ? -(t.lastUsedAt || 0) : key === 'status' ? order[tenantStatus(t).key] : String(t[key] || '').toLowerCase();
    return list.sort((a, b) => {
      if (!!b.favourite !== !!a.favourite) return b.favourite ? 1 : -1; // favourites always on top
      const va = val(a);
      const vb = val(b);
      const c = typeof va === 'number' ? va - vb : va.localeCompare(vb);
      return c * dir || a.name.localeCompare(b.name);
    });
  }

  // ------------------------------------------------------------ tenants page

  const COLUMNS = [
    { key: 'name', label: 'Tenant' },
    { key: 'domain', label: 'Domain' },
    { key: 'email', label: 'Admin account' },
    { key: 'tags', label: 'Tags', fixed: true },
    { key: 'last', label: 'Last opened' },
    { key: 'status', label: 'Status' },
  ];

  function renderTenantsPage(el) {
    if (!$('.tenants', el)) {
      el.innerHTML = `
        <div class="tenants">
          <div class="tlist">
            <div class="tools">
              <div class="q">${icon('search')}<input type="search" id="tsearch" placeholder="Search name, domain, email, notes" autocomplete="off" spellcheck="false" /></div>
              <div class="row" id="tagchips"></div>
              <div class="right"><button class="link-btn" id="go-bin"></button><button class="btn primary" id="add-tenant">${icon('plus')}Add tenant</button></div>
            </div>
            <div class="table-wrap" id="twrap"></div>
          </div>
          <aside class="detail" id="detail"></aside>
        </div>`;
      const s = $('#tsearch', el);
      s.value = state.query;
      s.addEventListener('input', () => {
        state.query = s.value;
        renderTable();
      });
      s.addEventListener('keydown', onTableKey);
      $('#add-tenant', el).onclick = () => editTenant(null);
      $('#go-bin', el).onclick = () => goPage('bin');
      $('#twrap', el).addEventListener('click', onTableClick);
      $('#twrap', el).addEventListener('dblclick', (e) => {
        const tr = e.target.closest('.trow');
        if (tr && !e.target.closest('[data-fav]')) openTenant(tr.dataset.id);
      });
      $('#twrap', el).addEventListener('contextmenu', (e) => {
        const tr = e.target.closest('.trow');
        if (!tr) return;
        e.preventDefault();
        selectTenant(tr.dataset.id);
        call('tenants:menu', { id: tr.dataset.id, x: e.clientX, y: e.clientY }).catch(showError);
      });
      $('#tagchips', el).addEventListener('click', (e) => {
        const b = e.target.closest('[data-tag]');
        if (!b) return;
        state.tag = b.dataset.tag;
        renderChips();
        renderTable();
      });
    }
    renderChips();
    renderTable();
  }

  function renderChips() {
    const box = $('#tagchips');
    if (!box) return;
    const tags = allTags();
    if (state.tag && !tags.some((t) => t.toLowerCase() === state.tag.toLowerCase())) state.tag = '';
    box.innerHTML = tags.length
      ? [`<button class="chip${state.tag ? '' : ' on'}" data-tag="">All</button>`]
          .concat(tags.map((t) => `<button class="chip${state.tag === t ? ' on' : ''}" data-tag="${esc(t)}">${esc(t)}</button>`))
          .join('')
      : '';
    const bin = $('#go-bin');
    if (bin) bin.textContent = state.deleted.length ? `Recycle bin (${state.deleted.length})` : 'Recycle bin';
  }

  function statusSignature() {
    return state.tenants.map((t) => `${t.id}:${tenantStatus(t).key}`).join('|');
  }

  function renderTable() {
    const wrap = $('#twrap');
    if (!wrap) return;
    state.statusSig = statusSignature();
    const scroll = wrap.scrollTop;
    const list = filtered();
    if (!state.selectedId || !list.some((t) => t.id === state.selectedId)) state.selectedId = list.length ? list[0].id : null;
    if (!state.tenants.length) {
      wrap.innerHTML = `<div class="empty">No tenants yet.<br /><button class="btn primary" data-add>${icon('plus')}Add your first tenant</button></div>`;
      $('[data-add]', wrap).onclick = () => editTenant(null);
    } else if (!list.length) {
      wrap.innerHTML = '<div class="empty">No tenants match your search.</div>';
    } else {
      const head = COLUMNS.map((c) => {
        const sorted = state.sort.key === c.key;
        return `<th class="${c.fixed ? '' : 'sortable'}${sorted ? ' sorted' : ''}" ${c.fixed ? '' : `data-sort="${c.key}"`}>${c.label}${sorted ? (state.sort.dir > 0 ? ' ▴' : ' ▾') : ''}</th>`;
      }).join('');
      const rows = list
        .map((t) => {
          const st = tenantStatus(t);
          return `<tr class="trow${t.id === state.selectedId ? ' sel' : ''}" data-id="${esc(t.id)}">
            <td class="fav"><button class="icon-btn${t.favourite ? ' on' : ''}" data-fav title="${t.favourite ? 'Remove from favourites' : 'Add to favourites'}">${icon('star')}</button></td>
            <td><span class="nm">${markEl(t.name)}${esc(t.name)}</span></td>
            <td class="muted">${esc(t.domain)}${t.otherDomains && t.otherDomains.length ? ` <span class="more" title="${esc(t.otherDomains.join(', '))}">+${t.otherDomains.length}</span>` : ''}</td>
            <td class="muted">${esc(t.email)}</td>
            <td>${t.tags.map((g) => `<span class="tag">${esc(g)}</span>`).join('')}</td>
            <td class="muted">${esc(fmtWhen(t.lastUsedAt))}</td>
            <td class="${st.cls}">${st.text}</td>
          </tr>`;
        })
        .join('');
      wrap.innerHTML = `<table><thead><tr><th></th>${head}</tr></thead><tbody>${rows}</tbody></table>`;
      paint(wrap);
      wrap.scrollTop = scroll;
    }
    renderDetail();
  }

  function onTableClick(e) {
    const th = e.target.closest('[data-sort]');
    if (th) {
      const key = th.dataset.sort;
      state.sort = state.sort.key === key ? { key, dir: -state.sort.dir } : { key, dir: 1 };
      return renderTable();
    }
    const tr = e.target.closest('.trow');
    if (!tr) return;
    if (e.target.closest('[data-fav]')) return toggleFavourite(tr.dataset.id);
    selectTenant(tr.dataset.id);
  }

  function selectTenant(id) {
    state.selectedId = id;
    $$('.trow').forEach((r) => r.classList.toggle('sel', r.dataset.id === id));
    renderDetail();
  }

  function onTableKey(e) {
    const list = filtered();
    const i = list.findIndex((t) => t.id === state.selectedId);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = list[Math.max(0, Math.min(list.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
      if (next) {
        selectTenant(next.id);
        const row = $(`.trow[data-id="${CSS.escape(next.id)}"]`);
        if (row) row.scrollIntoView({ block: 'nearest' });
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (state.selectedId) openTenant(state.selectedId);
    } else if (e.key === 'Escape' && e.target.value) {
      e.preventDefault();
      e.target.value = '';
      state.query = '';
      renderTable();
    }
  }

  function renderDetail() {
    const box = $('#detail');
    if (!box) return;
    const t = tenantById(state.selectedId);
    if (!t) {
      box.innerHTML = '<p class="muted">Select a tenant to see its details.</p>';
      return;
    }
    const open = !!tabForTenant(t.id);
    const st = tenantStatus(t);
    box.innerHTML = `
      <div class="dh">${markEl(t.name, true)}<div><b>${esc(t.name)}</b><span>${esc(t.domain || t.email || '')}</span></div></div>
      <button class="btn primary wide" data-open>${open ? 'Switch to tab' : 'Sign in'}</button>
      <dl>
        <dt>Admin account</dt><dd class="one" title="${esc(t.email)}">${esc(t.email) || '<span class="muted">Not saved</span>'}</dd>
        ${t.otherDomains && t.otherDomains.length ? `<dt>Other domains</dt><dd>${t.otherDomains.map(esc).join('<br />')}</dd>` : ''}
        <dt>Tenant ID</dt><dd>${t.tenantId ? esc(t.tenantId) : t.domain || t.email ? '<button class="link-btn" data-lookup>Look up</button>' : '<span class="muted">Add a domain to look it up</span>'}</dd>
        <dt>Status</dt><dd class="${st.cls}">${st.text}</dd>
        <dt>Passkey sign-in</dt><dd>${t.allowPasskeys ? 'On' : 'Off'}</dd>
        <dt>Start page</dt><dd>${t.startUrl ? esc(t.startUrl) : 'Microsoft 365 admin centre'}</dd>
      </dl>
      <div class="drow">
        <button class="btn small" data-copy="email" ${t.email ? '' : 'disabled'}>${icon('mail')}Copy email</button>
        <button class="btn small" data-copy="password" ${t.hasPassword ? '' : 'disabled'}>${icon('key')}Copy password</button>
      </div>
      <div class="dsec">Open in</div>
      <div class="centres">${state.portals
        .filter((p) => p.key !== 'm365')
        .map((p) => `<button data-portal="${esc(p.key)}" title="${esc(p.label)}">${esc(p.short)}</button>`)
        .join('')}</div>
      <div class="dsec">Report</div>
      <div id="detail-report">${detailReportHtml(t)}</div>
      ${t.notes ? `<div class="dsec">Notes</div><div class="dnotes">${esc(t.notes)}</div>` : ''}
      <div class="dfoot"><button class="btn small" data-edit>Edit</button><button class="btn small danger" data-delete>Delete</button></div>`;
    paint(box);
    $('[data-open]', box).onclick = () => openTenant(t.id);
    $$('[data-copy]', box).forEach((b) => (b.onclick = () => copyField(t.id, b.dataset.copy)));
    $$('[data-portal]', box).forEach((b) => (b.onclick = () => openTenantAt(t.id, b.dataset.portal)));
    $('[data-edit]', box).onclick = () => editTenant(t.id);
    $('[data-delete]', box).onclick = () => deleteTenant(t.id);
    const lk = $('[data-lookup]', box);
    if (lk) lk.onclick = () => lookupAndSave(t);
    paintMeters(box);
    wireReportButtons(box);
  }

  async function lookupAndSave(t) {
    try {
      const r = await call('tenants:lookup', t.domain || t.email);
      if (!r.found) return toast(`No Microsoft 365 tenant uses ${r.domain}.`);
      await call('tenants:update', { id: t.id, data: { tenantId: r.tenantId } });
      await loadTenants();
      renderAll();
      toast('Tenant ID saved.');
    } catch (ex) {
      showError(ex);
    }
  }

  // ------------------------------------------------------------ tenant actions

  async function openTenant(id) {
    try {
      await call('tabs:open', id);
      await loadTenants(); // updates "Last opened"
    } catch (ex) {
      showError(ex);
    }
  }

  async function openTenantAt(id, key) {
    try {
      await call('tabs:openAt', { tenantId: id, key });
      await loadTenants();
    } catch (ex) {
      showError(ex);
    }
  }

  async function toggleFavourite(id) {
    const t = tenantById(id);
    if (!t) return;
    try {
      await call('tenants:update', { id, data: { favourite: !t.favourite } });
      await loadTenants();
      renderAll();
    } catch (ex) {
      showError(ex);
    }
  }

  async function copyField(id, field) {
    try {
      const r = await call('clip:copy', { id, field });
      toast(field === 'password' ? `Password copied. It will be cleared in ${r.clearsInSeconds} seconds.` : 'Email copied.');
    } catch (ex) {
      showError(ex);
    }
  }

  async function deleteTenant(id) {
    const t = tenantById(id);
    if (!t) return;
    try {
      await call('tenants:remove', id);
      await loadTenants();
      renderAll();
      toast(`${t.name} moved to the recycle bin.`, {
        ms: 9000,
        action: {
          label: 'Undo',
          run: async () => {
            await call('tenants:restore', id).catch(showError);
            await loadTenants();
            state.selectedId = id;
            renderAll();
          },
        },
      });
    } catch (ex) {
      showError(ex);
    }
  }

  function odRow(value) {
    return `<div class="inline-row od-row"><input name="od" maxlength="255" value="${esc(value)}" placeholder="contoso.co.uk" aria-label="Other domain" />
      <button type="button" class="btn" data-od-remove title="Remove this domain">Remove</button></div>`;
  }

  async function editTenant(id) {
    let t = { name: '', domain: '', otherDomains: [], tenantId: '', email: '', password: '', tags: [], notes: '', startUrl: '', allowPasskeys: false };
    if (id) {
      try {
        t = await call('tenants:get', id);
      } catch (ex) {
        return showError(ex);
      }
    }
    let tenantId = t.tenantId || '';
    const saved = await modal(
      `<form autocomplete="off" novalidate>
        <h2>${id ? 'Edit tenant' : 'Add tenant'}</h2>
        <label>Tenant name<input name="name" maxlength="120" value="${esc(t.name)}" placeholder="Contoso Ltd" /></label>
        <label>Main domain
          <div class="inline-row"><input name="domain" maxlength="255" value="${esc(t.domain)}" placeholder="contoso.com or contoso.onmicrosoft.com" />
          <button type="button" class="btn" data-lookup>Look up</button></div>
        </label>
        <p class="lookup" data-lookup-out>${tenantId ? `Tenant ID ${esc(tenantId)}` : ''}</p>
        <div class="other-domains">
          <span class="od-label">Other domains</span>
          <div class="od-list" data-od-list>${(t.otherDomains || []).map((d) => odRow(d)).join('')}</div>
          <button type="button" class="link-btn" data-add-domain>+ Add domain</button>
        </div>
        <div class="grid2">
          <label>Admin email<input name="email" type="email" maxlength="320" value="${esc(t.email)}" placeholder="admin@contoso.onmicrosoft.com" /></label>
          <label>Password
            <div class="inline-row"><input name="password" type="password" value="${esc(t.password)}" />
            <button type="button" class="btn" data-reveal title="Show or hide the password">Show</button></div>
          </label>
        </div>
        <label>Tags <span class="muted small">(separate with commas)</span><input name="tags" maxlength="300" value="${esc(t.tags.join(', '))}" placeholder="Retail, Priority" /></label>
        <label class="check"><input type="checkbox" name="allowPasskeys" ${t.allowPasskeys ? 'checked' : ''} />
          <span>Allow passkey / security key sign-in for this tenant</span></label>
        <p class="hint">Leave off unless this admin account uses a passkey or a security key. When off, Windows won't ask "which security key?" when signing in. Authenticator, app codes and text codes work either way.</p>
        <label>Start page <span class="muted small">(blank opens the Microsoft 365 admin centre)</span>
          <input name="startUrl" maxlength="1000" value="${esc(t.startUrl)}" placeholder="https://admin.microsoft.com" /></label>
        <label>Notes<textarea name="notes" maxlength="20000" placeholder="Break-glass details, who to call, licence notes">${esc(t.notes)}</textarea></label>
        <p class="error" data-err></p>
        <div class="modal-actions"><button type="button" class="btn" data-cancel>Cancel</button>
        <button class="btn primary">${id ? 'Save changes' : 'Add tenant'}</button></div>
      </form>`,
      (root, close) => {
        const form = $('form', root);
        const f = form.elements;
        const out = $('[data-lookup-out]', root);
        $('[data-reveal]', root).onclick = (e) => {
          const showing = f.password.type === 'password';
          f.password.type = showing ? 'text' : 'password';
          e.currentTarget.textContent = showing ? 'Hide' : 'Show';
        };
        let lastLooked = t.domain;
        let pending = null; // a lookup still running when Save is pressed is waited for
        const lookup = (quiet) => (pending = doLookup(quiet).finally(() => (pending = null)));
        const doLookup = async (quiet) => {
          const q = f.domain.value.trim() || f.email.value.trim();
          if (!q) {
            if (!quiet) out.textContent = 'Enter a domain or admin email first.';
            return;
          }
          out.className = 'lookup';
          out.textContent = 'Looking up…';
          try {
            const r = await call('tenants:lookup', q);
            lastLooked = f.domain.value.trim();
            if (r.found) {
              tenantId = r.tenantId;
              if (!f.domain.value.trim()) f.domain.value = r.domain;
              out.className = 'lookup ok';
              out.textContent = `Found. Tenant ID ${r.tenantId}`;
            } else {
              tenantId = '';
              out.textContent = `No Microsoft 365 tenant uses ${r.domain}.`;
            }
          } catch (ex) {
            out.textContent = friendly(ex);
          }
        };
        $('[data-lookup]', root).onclick = () => lookup(false);
        // Other domains: + adds a row, Remove takes one away.
        const odList = $('[data-od-list]', root);
        const wireRows = () => $$('[data-od-remove]', odList).forEach((b) => (b.onclick = () => b.closest('.od-row').remove()));
        wireRows();
        $('[data-add-domain]', root).onclick = () => {
          odList.insertAdjacentHTML('beforeend', odRow(''));
          wireRows();
          const inputs = $$('input', odList);
          inputs[inputs.length - 1].focus();
        };
        f.domain.addEventListener('change', () => {
          if (f.domain.value.trim() !== lastLooked) {
            tenantId = '';
            if (f.domain.value.trim()) lookup(true);
            else out.textContent = '';
          }
        });
        form.onsubmit = async (e) => {
          e.preventDefault();
          if (pending) await pending;
          const err = $('[data-err]', root);
          const startUrl = f.startUrl.value.trim();
          if (startUrl && !/^https:\/\/[^\s]+$/i.test(startUrl)) {
            err.textContent = 'The start page must be a web address beginning with https://';
            return;
          }
          const data = {
            name: f.name.value,
            email: f.email.value,
            domain: f.domain.value,
            otherDomains: $$('[data-od-list] input', root).map((i) => i.value.trim()).filter(Boolean),
            tenantId,
            password: f.password.value,
            tags: f.tags.value,
            startUrl,
            notes: f.notes.value,
            allowPasskeys: f.allowPasskeys.checked,
          };
          try {
            const r = id ? await call('tenants:update', { id, data }) : await call('tenants:add', data);
            close(r);
          } catch (ex) {
            err.textContent = friendly(ex);
          }
        };
      }
    );
    if (saved) {
      await loadTenants();
      state.selectedId = saved.id;
      if (!id && !state.activeTabId) state.page = 'tenants';
      renderAll();
      toast(id ? 'Changes saved.' : `${saved.name} added.`);
    }
  }

  // ------------------------------------------------------------ tabs

  function activeTab() {
    return state.tabs.find((t) => t.id === state.activeTabId) || null;
  }

  const PAGE_TITLES = { tenants: 'All tenants', reports: 'Reports', mail: 'Mail check', activity: 'Activity', settings: 'Settings', bin: 'Recycle bin' };

  function renderTabs() {
    const strip = $('#tabstrip');
    strip.innerHTML =
      `<div class="tab home${state.activeTabId ? '' : ' on'}" data-tab="" role="tab">${PAGE_TITLES[state.page]}</div>` +
      state.tabs
        .map(
          (t) => `<div class="tab${t.id === state.activeTabId ? ' on' : ''}" data-tab="${esc(t.id)}" role="tab" title="${esc(t.name)}${t.pageTitle ? ': ' + esc(t.pageTitle) : ''}">
            ${t.loading ? '<span class="spinner"></span>' : `<span class="bar" data-colour="${esc(t.name)}"></span>`}
            <span class="label">${esc(t.name)}${t.isChild ? ` <span class="sub">${esc(subTitle(t))}</span>` : ''}</span>
            <button class="icon-btn x" data-close="${esc(t.id)}" title="Close tab (Ctrl+W). Clears its sign-in when it's the tenant's last tab">${icon('close')}</button>
          </div>`
        )
        .join('');
    paint(strip);
    $$('.menu button').forEach((b) => b.classList.toggle('on', !state.activeTabId && b.dataset.go === state.page));

    const t = activeTab();
    $('#toolbar').hidden = !t;
    $('#edge').hidden = !t;
    $('#signin-hint').hidden = !(t && t.onSignInPage && !t.covered);
    if (t) {
      $('#edge').style.setProperty('--t', tenantColour(t.name));
      $('[data-nav=back]').disabled = !t.canBack;
      $('[data-nav=forward]').disabled = !t.canForward;
      $('#addr-who').innerHTML = `${markEl(t.name)}${esc(t.name)}`;
      paint($('#addr-who'));
      $('#address').textContent = t.url.replace(/^https:\/\//, '');
      $('#address').title = t.url;
      const tenant = tenantById(t.tenantId);
      $('#tb-copy-pw').disabled = !tenant || !tenant.hasPassword;
      $('#tb-copy-email').disabled = !tenant || !tenant.email;
      $('#tb-notes').disabled = !tenant || !tenant.notes;
      $('#tb-signin').disabled = !tenant || !tenant.email || t.covered;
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
  $('#tb-copy-email').onclick = () => activeTab() && copyField(activeTab().tenantId, 'email');
  $('#tb-copy-pw').onclick = () => activeTab() && copyField(activeTab().tenantId, 'password');
  $('#tb-fullscreen').onclick = () => call('win:fullscreen').catch(showError);
  $('#tb-zoom').onclick = () => state.activeTabId && call('tabs:zoom', { id: state.activeTabId, action: 'reset' }).catch(showError);
  $('#tb-signin').onclick = async () => {
    const t = activeTab();
    if (!t) return;
    const ok = await confirmBox(
      'Sign in again?',
      `This signs ${esc(t.name)} out completely, including its other tabs, and signs back in with the saved email and password. You'll need to do the 2FA step again.`,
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
    el.innerHTML = `
      <div class="cover">
        <div class="spinner big"></div>
        <h2>Signing in to ${esc(t.name)}</h2>
        <p>Entering the email and password. The page appears when it's time for your 2FA.</p>
        <button class="btn" data-uncover>Show the page now</button>
      </div>`;
    $('[data-uncover]', el).onclick = () => call('tabs:uncover', t.id).catch(showError);
  }

  // Tell the main process exactly where tenant pages should be drawn.
  function sendBounds() {
    const r = $('#view-host').getBoundingClientRect();
    call('tabs:bounds', { x: r.left, y: r.top, width: r.width, height: r.height }).catch(() => {});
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
        const st = tenantStatus(tenant);
        const text = st.key === 'live' && tenant.email ? `Signed in as ${tenant.email}` : st.text;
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
    if (state.app) state.app.update = u;
    renderUpdate();
  });

  // ---- what's new (once, after an update)
  function whatsNewHtml(entries) {
    return entries.map((e) => `<h3>Version ${esc(e.version)}</h3><ul>${e.changes.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>`).join('');
  }
  async function showWhatsNew(w) {
    await modal(
      `<div class="whats-new"><h2>What's new in TenantHop ${esc(w.version)}</h2>${whatsNewHtml(w.entries)}
        <div class="modal-actions"><button class="btn primary" data-cancel>OK</button></div></div>`,
      () => {}
    );
  }
  async function maybeShowWhatsNew() {
    const w = state.app && state.app.whatsNew;
    if (!w || state.whatsNewShown) return;
    state.whatsNewShown = true;
    call('app:whatsNewSeen').catch(() => {});
    await showWhatsNew(w);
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
                   <span>${t.finished ? esc(fmtDuration(t.ms)) : t.open ? 'Open now' : 'Time unknown'} in ${t.sessions} session${t.sessions === 1 ? '' : 's'}</span></div></div>`
                 )
                 .join('')}</div>
               <h3>Sessions</h3>
               <table class="list"><colgroup><col class="c-name" /><col class="c-date" /><col class="c-date" /><col /></colgroup>
               <thead><tr><th>Tenant</th><th>Opened</th><th>Closed</th><th>Time</th></tr></thead><tbody>${list
                 .map(
                   (e) => `<tr><td><span class="nm">${markEl(e.name)}${esc(e.name)}</span></td><td>${esc(fmtDate(e.start))}</td>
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
    box.innerHTML = backups.items.length
      ? `<table class="list compact"><thead><tr><th>Made</th><th>Type</th><th></th></tr></thead><tbody>${backups.items
          .map((b) => `<tr><td>${esc(fmtDate(b.created))}</td><td class="muted">${esc(b.reason === 'first' ? 'After setup' : b.reason === 'weekly' ? 'Weekly' : b.reason === 'manual' ? 'Made by you' : b.reason || '')}</td><td class="actions"><button class="btn small" data-bk-restore="${esc(b.file)}">Restore</button></td></tr>`)
          .join('')}</tbody></table>`
      : '<p class="muted">No backups yet.</p>';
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

  function wireBackupSection(el) {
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
    $$('.meter i', root).forEach((i) => i.style.setProperty('width', `${i.dataset.pct}%`));
  }

  // The Reports page: drawn once, then its parts (running, saved, people found) update on their own,
  // so typing in the search box is never interrupted.
  function renderReports(el) {
    el.innerHTML = `
      <div class="doc">
        <div class="doc-head">
          <div class="dt"><h2>Reports</h2><p class="muted">A report shows a tenant's users, admins and their MFA, licences, groups, mailboxes, devices and mail settings, with what changed since the last one and a list of things worth checking. Right-click a tenant and choose Run report, or run several at once. Reports are saved encrypted on this computer.</p></div>
          <button class="btn" data-run-many>Run for several tenants…</button>
        </div>
        <div class="q wide-q">${icon('search')}<input type="search" id="rsearch" placeholder="Search tenants, or a person or mailbox across the latest reports" value="${esc(state.reportQuery)}" autocomplete="off" spellcheck="false" /></div>
        <div id="rjobs"></div>
        <div id="rpeople"></div>
        <div id="rtable"></div>
      </div>`;
    $('[data-run-many]', el).onclick = runManyDialog;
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
                 <td class="actions"><button class="btn small" data-ropen="${esc(r.id)}">Open</button><button class="btn small" data-rsave="${esc(r.id)}">Save a copy…</button><button class="btn small" data-rpdf="${esc(r.id)}">PDF…</button><button class="btn small danger" data-rdel="${esc(r.id)}">Delete</button></td></tr>`;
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
      ? `<h3>People and mailboxes</h3><table class="list"><colgroup><col class="c-name" /><col class="c-date" /><col /><col /><col class="c-act" /></colgroup>
        <thead><tr><th>Name</th><th>Address</th><th>What</th><th>Tenant</th><th></th></tr></thead><tbody>${hits
          .map(
            (h) => `<tr><td>${esc(h.name)}</td><td class="muted">${esc(h.address)}</td><td class="muted">${esc(h.kind)}</td>
            <td><span class="nm">${markEl(h.tenantName)}${esc(h.tenantName)}</span> <span class="muted small">report ${esc(fmtWhen(h.createdAt))}</span></td>
            <td class="actions"><button class="btn small" data-ropen="${esc(h.reportId)}">Open report</button></td></tr>`
          )
          .join('')}</tbody></table>`
      : `<p class="muted">Nobody called "${esc(q)}" in the latest reports. Reports made before version 1.3.1 can't be searched; run them again to include them.</p>`;
    paint(box);
    wireReportButtons(box);
  }

  // Pick tenants (by tag or one by one) and queue a report for each.
  async function runManyDialog() {
    const tenants = [...state.tenants].sort((a, b) => a.name.localeCompare(b.name));
    if (!tenants.length) return toast('Add a tenant first.');
    const tags = allTags();
    const ids = await modal(
      `<form novalidate><h2>Run reports for several tenants</h2>
        <p class="muted">Reports run one after another. If a tenant needs you to sign in or do MFA, TenantHop opens it and waits for you, then moves on to the next.</p>
        ${tags.length ? `<div class="row chips">${tags.map((t) => `<button type="button" class="chip" data-pick-tag="${esc(t)}">${esc(t)}</button>`).join('')}<button type="button" class="chip" data-pick-all>All</button><button type="button" class="chip" data-pick-none>None</button></div>` : ''}
        <div class="picklist">${tenants
          .map((t) => `<label class="check"><input type="checkbox" name="t" value="${esc(t.id)}" ${state.reportJobs[t.id] ? 'disabled' : ''} /><span class="nm">${markEl(t.name)}${esc(t.name)}</span>${t.tags.length ? `<span class="muted small">${esc(t.tags.join(', '))}</span>` : ''}${state.reportJobs[t.id] ? '<span class="muted small">already running</span>' : ''}</label>`)
          .join('')}</div>
        <p class="error" data-err></p>
        <div class="modal-actions"><button type="button" class="btn" data-cancel>Cancel</button><button class="btn primary" data-run-go>Run reports</button></div></form>`,
      (root, close) => {
        const boxes = $$('input[name=t]', root).filter((b) => !b.disabled);
        const goBtn = $("[data-run-go]", root);
        const count = () => {
          const n = boxes.filter((b) => b.checked).length;
          goBtn.textContent = n ? `Run ${n} report${n === 1 ? '' : 's'}` : 'Run reports';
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

  // ---- mail check
  function checkTenantMail(id) {
    state.mail.tenantId = id;
    state.mail.domain = '';
    goPage('mail');
    runMailCheck({ tenantId: id });
  }

  async function runMailCheck(arg) {
    if (state.mail.busy) return;
    state.mail.busy = true;
    drawMailResults();
    try {
      state.mail.result = await call('mail:check', arg);
    } catch (ex) {
      showError(ex);
    } finally {
      state.mail.busy = false;
      drawMailResults();
    }
  }

  function renderMailCheck(el) {
    const tenants = [...state.tenants].sort((a, b) => a.name.localeCompare(b.name));
    el.innerHTML = `
      <div class="doc">
        <div class="doc-head"><div class="dt"><h2>Mail check</h2>
          <p class="muted">Checks a domain's mail records in public DNS: MX, SPF (including the 10-lookup limit), DMARC and the Microsoft 365 DKIM records. Anything wrong comes with the exact record to add or change at the DNS host. Nothing is changed, and no sign-in is needed.</p></div></div>
        <div class="mc-form">
          <form id="mc-type" class="row" novalidate>
            <input id="mc-input" placeholder="contoso.com, fabrikam.co.uk, or an email address" value="${esc(state.mail.text)}" autocomplete="off" spellcheck="false" />
            <button class="btn primary">Check</button>
          </form>
          <form id="mc-tenant" class="row" novalidate>
            <span class="muted">or a tenant</span>
            <select id="mc-tenant-pick" class="autow" aria-label="Tenant">${tenants.map((t) => `<option value="${esc(t.id)}" ${t.id === state.mail.tenantId ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select>
            <select id="mc-domain-pick" class="autow" aria-label="Domain"><option value="">All domains</option></select>
            <button class="btn" ${tenants.length ? '' : 'disabled'}>Check</button>
          </form>
          <p class="hint" id="mc-domain-hint">A tenant's domains are the ones saved with it, plus any more found in its newest report. A report also gives the exact DKIM values Microsoft 365 expects.</p>
        </div>
        <div id="mc-results"></div>
      </div>`;
    const input = $('#mc-input', el);
    input.oninput = () => (state.mail.text = input.value);
    $('#mc-type', el).onsubmit = (e) => {
      e.preventDefault();
      runMailCheck({ text: input.value });
    };
    const tPick = $('#mc-tenant-pick', el);
    const dPick = $('#mc-domain-pick', el);
    if (!state.mail.tenantId && tenants.length) state.mail.tenantId = tenants[0].id;
    tPick.onchange = () => {
      state.mail.tenantId = tPick.value;
      state.mail.domain = '';
      loadDomainPick();
    };
    dPick.onchange = () => (state.mail.domain = dPick.value);
    loadDomainPick();
    $('#mc-tenant', el).onsubmit = (e) => {
      e.preventDefault();
      const id = tPick.value;
      if (!id) return;
      state.mail.tenantId = id;
      runMailCheck(dPick.value ? { tenantId: id, domain: dPick.value } : { tenantId: id });
    };
    drawMailResults();
    if (!state.mail.result) input.focus();
  }

  // Fills the domain dropdown with the chosen tenant's domains.
  async function loadDomainPick() {
    const pick = $('#mc-domain-pick');
    const id = state.mail.tenantId;
    if (!pick || !id) return;
    let info = { domains: [], reportAt: null, dkimKnown: false };
    try {
      info = await call('mail:tenantDomains', id);
    } catch (ex) {
      showError(ex);
    }
    if (!$('#mc-domain-pick') || state.mail.tenantId !== id) return; // changed meanwhile
    const n = info.domains.length;
    pick.innerHTML =
      `<option value="">${n === 1 ? 'Its domain' : `All ${n} domains`}</option>` +
      info.domains
        .map((d, i) => `<option value="${esc(d.name)}" ${d.name === state.mail.domain ? 'selected' : ''}>${esc(d.name)}${i === 0 && d.from === 'saved' ? ' (main)' : d.from === 'report' ? ' (from report)' : ''}</option>`)
        .join('');
    pick.disabled = n < 2;
    const hint = $('#mc-domain-hint');
    if (hint) {
      hint.textContent = !n
        ? 'This tenant has no domain saved. Add one with Edit on the Tenants page, or run a report to find its domains.'
        : info.reportAt
          ? `Domains saved with the tenant, plus any more found in its report from ${fmtAgo(info.reportAt)}, which also gives the exact DKIM values Microsoft 365 expects.`
          : 'Domains saved with the tenant. Run a report to also find any others and the exact DKIM values Microsoft 365 expects.';
    }
  }

  const MC_STATUS = { OK: ['All good', 'ok'], WARN: ['Changes recommended', 'warn'], FIX: ['Must fix', 'bad'], ERROR: ["Couldn't check", 'warn'] };
  const MC_LEVEL = { fix: ['Must fix', 'bad'], recommended: ['Recommended', 'warn'], note: ['Note', ''] };

  // "Add a TXT record named _dmarc.contoso.com" etc.
  function changeWords(c, domain) {
    const name = c.host === '@' ? domain : `${c.host}.${domain}`;
    const what = `<b>${esc(c.type)}</b> record <code>${esc(name)}</code>`;
    if (c.action === 'ADD') return `Add a ${what} with this value:`;
    if (c.action === 'REPLACE') return `Change the ${what} to:`;
    return `Edit the ${what}, starting from:`;
  }

  function mailSummary(m) {
    const n = (lv) => m.actions.filter((a) => a.level === lv).length;
    const fix = n('fix');
    const rec = n('recommended');
    if (!fix && !rec) return 'Nothing to change: SPF, DKIM and DMARC are all in place.';
    const parts = [];
    if (fix) parts.push(`${fix} ${fix === 1 ? 'thing' : 'things'} must be fixed`);
    if (rec) parts.push(`${rec} ${rec === 1 ? 'change is' : 'changes are'} recommended`);
    return `${parts.join(' and ')}. Do them in this order:`;
  }

  function mailCard(m) {
    const [label, kind] = MC_STATUS[m.status] || [m.status, ''];
    const head = `<div class="mc-head"><b>${esc(m.domain)}</b><span class="pill ${kind}">${label}</span></div>`;
    if (m.status === 'ERROR') return `<div class="mc">${head}<p class="error">${esc(m.error)}</p></div>`;
    const spf = m.spf || {};
    const dm = m.dmarc || {};
    const dk = m.dkim || {};
    const missing = '<span class="bad-text">Missing</span>';
    const dkimRow = (sel) => {
      const want = dk.expected && dk.expected[sel];
      if (!dk[sel]) return missing;
      if (want && dk[sel] !== want) return `<span class="bad-text">Wrong:</span> <code>${esc(dk[sel])}</code>`;
      return `<code>${esc(dk[sel])}</code>`;
    };
    const rows = [
      ['MX', m.mx.hosts.length ? `${esc(m.mx.hosts.join(', '))}${m.mx.microsoft ? ' <span class="muted">(Microsoft 365)</span>' : ''}` : '<span class="muted">None</span>'],
      ['SPF', spf.record ? `<code class="wrap">${esc(spf.record)}</code><span class="muted small block">${spf.lookups > 10 ? `${spf.lookups} DNS lookups, over the limit of 10` : `${spf.lookups} of the 10 DNS lookups allowed`}${spf.breakdown && spf.breakdown.length ? `: ${esc(spf.breakdown.map((b) => `${b.term} ${b.lookups}`).join(', '))}` : ''}</span>` : missing],
      ['DMARC', dm.record ? `<code class="wrap">${esc(dm.record)}</code>` : missing],
      ['DKIM selector1', dkimRow('selector1')],
      ['DKIM selector2', dkimRow('selector2')],
    ];
    if (dk.enabled != null) rows.push(['DKIM signing', dk.enabled ? 'On in Microsoft 365' : '<span class="bad-text">Off in Microsoft 365</span>']);
    const actions = (m.actions || []).map((a, i) => {
      const [lv, lk] = MC_LEVEL[a.level];
      return `<li class="mc-act ${a.level}">
        <div class="mc-act-head"><span class="mc-num">${i + 1}</span><span class="pill ${lk}">${lv}</span></div>
        <div class="mc-act-body">
          <p class="mc-problem">${esc(a.problem)}</p>
          ${
            a.change
              ? `<div class="mc-change"><div class="mc-where">${changeWords(a.change, m.domain)}</div>
                 <div class="mc-fix-value"><code class="wrap">${esc(a.change.value)}</code><button class="btn small" data-copy-text="${esc(a.change.value)}">Copy</button></div></div>`
              : ''
          }
          ${a.how ? `<p class="mc-how">${esc(a.how)}</p>` : ''}
        </div></li>`;
    });
    return `<div class="mc">${head}
      <p class="mc-summary-line">${mailSummary(m)}</p>
      ${actions.length ? `<ol class="mc-actions">${actions.join('')}</ol>` : ''}
      <details class="mc-current"${m.status === 'OK' ? ' open' : ''}><summary>Current records</summary><dl class="mc-facts">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl></details>
    </div>`;
  }

  function drawMailResults() {
    const box = $('#mc-results');
    if (!box) return;
    $$('#mc-type button, #mc-tenant button').forEach((b) => (b.disabled = state.mail.busy));
    if (state.mail.busy) {
      box.innerHTML = '<p class="muted"><span class="spinner"></span> Checking DNS…</p>';
      return;
    }
    const r = state.mail.result;
    if (!r) {
      box.innerHTML = '';
      return;
    }
    const n = r.results.length;
    const counts = ['FIX', 'WARN', 'OK', 'ERROR'].map((k) => [k, r.results.filter((x) => x.status === k).length]).filter(([, c]) => c);
    const src = r.source.from === 'tenant' ? ` for ${esc(r.source.name)}` : '';
    box.innerHTML = `
      <div class="mc-summary"><span>Checked ${n} domain${n === 1 ? '' : 's'} at ${esc(fmtTime(r.checkedAt))}${src}: ${counts.map(([k, c]) => `${c} ${{ FIX: c === 1 ? 'has something to fix' : 'have something to fix', WARN: c === 1 ? 'has recommended changes' : 'have recommended changes', OK: 'all good', ERROR: "couldn't be checked" }[k]}`).join(', ')}.</span>
        ${r.fixesText ? '<button class="btn" data-copy-all>Copy all changes</button>' : ''}</div>
      ${r.results.map(mailCard).join('')}`;
    $$('[data-copy-text]', box).forEach(
      (b) =>
        (b.onclick = () =>
          call('clip:text', b.dataset.copyText)
            .then(() => toast('Copied.'))
            .catch(showError))
    );
    const all = $('[data-copy-all]', box);
    if (all)
      all.onclick = () =>
        call('clip:text', r.fixesText)
          .then(() => toast('All changes copied, ready to paste into an email or ticket.'))
          .catch(showError);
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
    if (!state.activeTabId && state.page === 'tenants') renderDetail();
    renderStatus();
  }

  async function onReportProgress(j) {
    if (['done', 'failed', 'cancelled'].includes(j.state)) {
      delete state.reportJobs[j.tenantId];
      if (j.state === 'done') {
        await loadReports();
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

  function detailReportHtml(t) {
    if (!t) return '';
    const job = state.reportJobs[t.id];
    if (job) return reportJobLine(job, { compact: true });
    const mine = state.reports.filter((r) => r.tenantId === t.id && !r.unreadable).slice(0, 3);
    const last = mine[0];
    return `<p class="last-report">${last ? `Last report <b>${esc(fmtAgo(last.createdAt))}</b>` : 'No report yet'}</p>
      <button class="btn small" data-run-report="${esc(t.id)}">Run report</button>
      ${mine.length ? `<ul class="rlist">${mine.map((r) => `<li><button class="link-btn" data-ropen="${esc(r.id)}">${esc(reportWhen(r.createdAt))}</button>${r.summary && r.summary.issues ? `<span class="warn-text">${r.summary.issues} to check</span>` : ''}</li>`).join('')}</ul>` : ''}`;
  }

  function renderSettings(el) {
    const a = state.app;
    const sec = (title, hint, body) => `<div class="section"><div class="sl"><h3>${title}</h3>${hint ? `<p class="hint">${hint}</p>` : ''}</div><div class="sr">${body}</div></div>`;
    el.innerHTML = `
      <div class="doc">
        <div class="doc-head"><div class="dt"><h2>Settings</h2></div></div>
        ${sec('Appearance', '', `<div class="seg">${['system', 'light', 'dark'].map((t) => `<button data-theme="${t}" class="${a.theme === t ? 'on' : ''}">${t === 'system' ? 'Match system' : t[0].toUpperCase() + t.slice(1)}</button>`).join('')}</div>`)}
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
             <p class="hint">Closing a forgotten tab also clears its sign-in. A tenant only closes when none of its tabs has been used for that long.</p>`
        )}
        ${sec(
          'Backups',
          'A backup is made after setup and then once a week, and the 6 newest are kept. Backups stay encrypted and can only be restored on this computer and user account. To move to another computer, use an encrypted export.',
          `<div class="row"><button class="btn" data-bk-now>Back up now</button><button class="btn" data-bk-open>Open folder</button><button class="btn" data-bk-change>Change folder…</button></div>
           <p class="mono small" id="bk-dir">${esc(a.backupDir)}</p>
           <div id="bk-list"></div>`
        )}
        ${sec(
          'Reports',
          'Older reports of a tenant can be deleted automatically when a new one is saved.',
          `<div class="row"><label class="check flat">Keep
            <select data-report-keep class="autow">${[0, 5, 10, 20, 50]
              .map((n) => `<option value="${n}" ${Number(a.reportKeep || 0) === n ? 'selected' : ''}>${n ? `the newest ${n} reports of each tenant` : 'every report'}</option>`)
              .join('')}</select></label></div>`
        )}
        ${sec(
          'Import and export',
          'Import accepts TenantHop exports and CSV files with columns such as name, email, password, domain, tags and notes. Tenants already saved are skipped.',
          `<div class="row">
            <button class="btn" data-import>Import…</button>
            <button class="btn" data-export-enc>Export (encrypted)…</button>
            <button class="btn" data-export-csv>Export as spreadsheet (CSV)…</button>
          </div>`
        )}
        ${sec(
          'Updates',
          '',
          `<p>TenantHop ${esc(a.version)}${a.update ? `. Version ${esc(a.update.version)} is available.` : ''}</p>
           <p class="muted small" data-last-check>${lastCheckText()}</p>
           <div class="row"><label class="check flat"><input type="checkbox" data-upd ${a.checkUpdates ? 'checked' : ''} /> Check for new versions automatically</label></div>
           <div class="row"><button class="btn small" data-upd-now>Check now</button><button class="btn small" data-changelog>What's new</button></div>`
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
    $('[data-upd-now]', el).onclick = checkUpdatesNow;
    $('[data-import]', el).onclick = importFlow;
    $('[data-export-enc]', el).onclick = exportEncrypted;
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
      toast(u ? `Version ${u.version} is available. Use Update now in the status bar.` : "You're on the latest version.");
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

  async function exportCSV() {
    const ok = await confirmBox(
      'Export as spreadsheet?',
      'The CSV file is not encrypted. Anyone who opens it can read every password. Delete it as soon as you no longer need it.',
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
    if (picked.format === 'encrypted') {
      let result = null;
      const password = await passwordBox({
        title: 'Import encrypted export',
        text: `Enter the password that was used when ${esc(picked.file)} was exported.`,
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
    await loadTenants();
    renderAll();
    toast(`Imported ${r.added} tenant${r.added === 1 ? '' : 's'}${r.skipped ? `. Skipped ${r.skipped} already saved or without a name` : ''}.`, { ms: 9000 });
  }

  // ------------------------------------------------------------ Ctrl+K palette

  function portalFor(word) {
    if (!word || word.length < 2) return null;
    return state.portals.find((p) => p.short.toLowerCase().startsWith(word) || p.words.some((w) => w.startsWith(word))) || null;
  }

  function paletteCommands() {
    const a = state.app;
    const list = [
      { label: 'Add tenant', keys: 'Ctrl+N', run: () => editTenant(null) },
      { label: 'All tenants', run: () => goPage('tenants') },
      { label: 'Reports', run: () => goPage('reports') },
      { label: 'Mail check', run: () => goPage('mail') },
      { label: 'Activity', run: () => goPage('activity') },
      { label: 'Backups', run: () => goPage('settings') },
      { label: 'Settings', run: () => goPage('settings') },
      { label: 'Recycle bin', run: () => goPage('bin') },
      { label: 'Import tenants', run: importFlow },
      { label: 'Export tenants (encrypted)', run: exportEncrypted },
      { label: 'Theme: light', run: () => setTheme('light') },
      { label: 'Theme: dark', run: () => setTheme('dark') },
      { label: 'Theme: match system', run: () => setTheme('system') },
      { label: 'Check for updates', run: checkUpdatesNow },
      { label: "What's new", run: showChangelog },
    ];
    if (state.tabs.length) list.push({ label: 'Close all tenant tabs', run: () => call('tabs:closeAll').catch(showError) });
    if (a.needsPassword) list.push({ label: 'Lock TenantHop', run: lockNow });
    return list;
  }

  function paletteItems(query) {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const groups = [];
    const last = words[words.length - 1] || '';
    const wantsReport = words.length >= 2 && last.length >= 3 && 'report'.startsWith(last);
    const portal = words.length >= 2 && !wantsReport ? portalFor(last) : null;
    const tWords = portal || wantsReport ? words.slice(0, -1) : words;
    const matches = state.tenants.filter((t) => {
      const hay = `${t.name} ${domainsOf(t).join(' ')} ${t.email} ${t.tags.join(' ')}`.toLowerCase();
      return tWords.every((w) => hay.includes(w));
    });
    const rank = (t) => (t.name.toLowerCase().startsWith(tWords[0] || '') ? 0 : 1) + (t.favourite ? 0 : 0.5);
    matches.sort((a, b) => rank(a) - rank(b) || (b.lastUsedAt || 0) - (a.lastUsedAt || 0) || a.name.localeCompare(b.name));
    const tenantItem = (t) => {
      const st = tenantStatus(t);
      return {
        mark: t.name,
        label: esc(t.name),
        sub: st.key === 'none' ? esc(t.domain || t.email) : st.text,
        run: () => openTenant(t.id),
      };
    };

    if (wantsReport) {
      groups.push({
        title: 'Run report',
        items: matches.slice(0, 6).map((t) => ({ mark: t.name, label: `${esc(t.name)} <em>report</em>`, sub: state.reportJobs[t.id] ? 'Running' : '', run: () => runReport(t.id) })),
      });
    }
    if (portal) {
      groups.push({
        title: `Open in ${portal.short}`,
        items: matches.slice(0, 6).map((t) => ({ mark: t.name, label: `${esc(t.name)} <em>in ${esc(portal.short)}</em>`, sub: '', run: () => openTenantAt(t.id, portal.key) })),
      });
    }
    if (!words.length) {
      if (state.tabs.length)
        groups.push({
          title: 'Open tabs',
          items: state.tabs.map((x) => ({ mark: x.name, label: `${esc(x.name)}${x.isChild ? ` <em>${esc(subTitle(x))}</em>` : ''}`, sub: '', run: () => selectTab(x.id) })),
        });
      const recent = [...state.tenants].filter((t) => t.lastUsedAt).sort((a, b) => b.lastUsedAt - a.lastUsedAt).slice(0, 5);
      if (recent.length) groups.push({ title: 'Recent', items: recent.map(tenantItem) });
    } else if (!portal && !wantsReport) {
      groups.push({ title: 'Tenants', items: matches.slice(0, 8).map(tenantItem) });
    }
    const cmds = paletteCommands().filter((c) => words.every((w) => c.label.toLowerCase().includes(w)));
    groups.push({ title: 'Commands', items: (words.length ? cmds : cmds.slice(0, 6)).map((c) => ({ icon: 'cmd', label: esc(c.label), sub: c.keys || '', run: c.run })) });
    return groups.filter((g) => g.items.length);
  }

  function openPalette() {
    if (openModals || $('#screen-main').hidden) return;
    let groups = [];
    let flat = [];
    let hl = 0;
    modal(
      `<div class="pq">${icon('search')}<input id="pq" placeholder="Tenant name, or tenant and admin centre: contoso exchange" autocomplete="off" spellcheck="false" /></div>
       <div class="plist" id="plist"></div>
       <div class="pfoot">Enter opens. Add an admin centre after a tenant name to go straight there.</div>`,
      (root, close) => {
        const input = $('#pq', root);
        const box = $('#plist', root);
        const draw = () => {
          groups = paletteItems(input.value);
          flat = groups.flatMap((g) => g.items);
          hl = Math.min(hl, Math.max(0, flat.length - 1));
          let i = 0;
          box.innerHTML = flat.length
            ? groups
                .map(
                  (g) =>
                    `<div class="pgroup">${esc(g.title)}</div>` +
                    g.items
                      .map((it) => {
                        const n = i++;
                        return `<div class="pitem${n === hl ? ' hl' : ''}" data-i="${n}"><span class="pico">${it.mark ? markEl(it.mark) : icon(it.icon || 'cmd')}</span><span class="pl">${it.label}</span><span class="ps">${it.sub || ''}</span></div>`;
                      })
                      .join('')
                )
                .join('')
            : '<div class="empty">Nothing matches.</div>';
          paint(box);
          const cur = $('.pitem.hl', box);
          if (cur) cur.scrollIntoView({ block: 'nearest' });
        };
        const run = (n) => {
          const it = flat[n];
          if (!it) return;
          close(null);
          it.run();
        };
        input.addEventListener('input', () => {
          hl = 0;
          draw();
        });
        input.addEventListener('keydown', (e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            hl = (hl + (e.key === 'ArrowDown' ? 1 : -1) + flat.length) % Math.max(1, flat.length);
            draw();
          } else if (e.key === 'Enter') {
            e.preventDefault();
            run(hl);
          }
        });
        box.addEventListener('mousemove', (e) => {
          const it = e.target.closest('.pitem');
          if (it && Number(it.dataset.i) !== hl) {
            hl = Number(it.dataset.i);
            $$('.pitem', box).forEach((x) => x.classList.toggle('hl', Number(x.dataset.i) === hl));
          }
        });
        box.addEventListener('click', (e) => {
          const it = e.target.closest('.pitem');
          if (it) run(Number(it.dataset.i));
        });
        draw();
      },
      { cls: 'palette', top: true }
    );
  }
  $('#btn-palette').onclick = openPalette;
  api.on('ui:palette', openPalette);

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
    b.title = `Theme: ${t === 'system' ? 'match system' : t}. Click to change`;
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
  api.on('ui:tenant-action', ({ id, action }) => {
    if (action === 'favourite') toggleFavourite(id);
    if (action === 'edit') editTenant(id);
    if (action === 'delete') deleteTenant(id);
    if (action === 'mailcheck') checkTenantMail(id);
  });
  api.on('backups:changed', () => {
    if (state.page === 'settings' && !state.activeTabId) renderBackupList();
  });
  api.on('report:progress', onReportProgress);

  function renderAll() {
    renderTabs();
    if (!state.activeTabId) renderPage();
    renderStatus();
  }

  refreshState().catch((ex) => {
    document.body.textContent = friendly(ex);
  });
})();
