'use strict';
// TenantHop window: tenant list, search, tabs, dialogs and settings.
// It talks to the rest of the app only through window.tenanthop (see preload.js).

(() => {
  const api = window.tenanthop;
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

  // ------------------------------------------------------------ helpers

  const MESSAGES = {
    NAME_REQUIRED: 'Please enter a tenant name.',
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
    UPDATE_DOWNLOAD_FAILED: "The update didn't download completely. Check your internet connection and try again.",
    UPDATE_CHECKSUM_FAILED: "The downloaded update didn't match GitHub's fingerprint for it, so it wasn't installed. Try again later.",
    UPDATE_INSTALL_FAILED: "The update couldn't be installed. You can download it from the Releases page instead.",
    NO_UPDATE: 'There is no update to install.',
    UPDATE_CHECK_FAILED: "Couldn't reach GitHub to check for updates. Check your internet connection and try again.",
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

  function daysLeft(ms) {
    return Math.max(0, Math.ceil((ms - Date.now()) / 864e5));
  }

  const ICONS = {
    back: '<path d="M15 18l-6-6 6-6"/>',
    forward: '<path d="M9 18l6-6-6-6"/>',
    reload: '<path d="M21 12a9 9 0 1 1-2.6-6.4M21 4v5h-5"/>',
    home: '<path d="M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
    auto: '<circle cx="12" cy="12" r="9"/><path d="M12 3v18" /><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16v4z"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/>',
    key: '<circle cx="7.5" cy="15.5" r="3.5"/><path d="M10 13l9-9M16 7l2 2M19 4l2 2"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
    up: '<path d="M18 15l-6-6-6 6"/>',
    sidebar: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
    expand: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
    down: '<path d="M6 9l6 6 6-6"/>',
    star: '<path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  };

  function icon(name) {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
  }

  // ------------------------------------------------------------ state

  const state = {
    app: null,
    tenants: [],
    deleted: [],
    tabs: [],
    activeTabId: null,
    page: 'home', // what the Home tab shows: home | bin | settings
    query: '',
    tag: '',
    sort: 'name',
    highlight: 0,
    notesOpen: false,
    findTabId: null, // tab the find bar is searching
  };

  // ------------------------------------------------------------ toasts

  function toast(text, { kind = 'info', action, ms = 5000 } = {}) {
    const el = document.createElement('div');
    el.className = `toast ${kind}`;
    el.innerHTML = `<span>${esc(text)}</span>`;
    if (action) {
      const b = document.createElement('button');
      b.textContent = action.label;
      b.onclick = () => {
        el.remove();
        action.run();
      };
      el.appendChild(b);
    }
    // With the tenant list hidden, messages use the bar under the page instead.
    const box = document.body.classList.contains('sidebar-hidden') ? $('#toast-bar') : $('#toasts');
    box.appendChild(el);
    const keep = box.id === 'toast-bar' ? 1 : 3; // keep it readable; the bottom bar shows just the latest
    while (box.children.length > keep) box.firstElementChild.remove();
    setTimeout(() => el.remove(), ms);
  }

  function showError(err) {
    toast(friendly(err), { kind: 'error', ms: 7000 });
  }

  // ------------------------------------------------------------ modals

  let openModals = 0;

  function setModalOpen(delta) {
    openModals = Math.max(0, openModals + delta);
    call('tabs:hide', openModals > 0).catch(() => {});
  }

  // Shows a dialog. `build(root, close)` fills it in. Resolves with whatever close() gets.
  function modal(html, build) {
    return new Promise((resolve) => {
      const back = document.createElement('div');
      back.className = 'modal-back';
      back.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${html}</div>`;
      $('#modal-root').appendChild(back);
      setModalOpen(1);
      let done = false;
      const close = (value) => {
        if (done) return;
        done = true;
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
      back.addEventListener('mousedown', (e) => {
        if (e.target === back) close(null);
      });
      $$('[data-cancel]', back).forEach((b) => (b.onclick = () => close(null)));
      build(back, close);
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
    $('#btn-lock').hidden = !a.needsPassword;
    renderThemeButton();
    renderUpdate();
    maybeShowWhatsNew();
    loadTenants().then(() => {
      renderAll();
      sendBounds();
    });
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
      toast('All set. Add your first tenant to get started.');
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

  // ------------------------------------------------------------ tenants

  async function loadTenants() {
    const { active, deleted } = await call('tenants:list');
    state.tenants = active;
    state.deleted = deleted;
  }

  function allTags() {
    const set = new Map();
    for (const t of state.tenants) for (const tag of t.tags) set.set(tag.toLowerCase(), tag);
    return [...set.values()].sort((a, b) => a.localeCompare(b));
  }

  function filtered() {
    const words = state.query.toLowerCase().split(/\s+/).filter(Boolean);
    let list = state.tenants.filter((t) => {
      if (state.tag && !t.tags.some((x) => x.toLowerCase() === state.tag.toLowerCase())) return false;
      if (!words.length) return true;
      const hay = `${t.name} ${t.domain} ${t.email} ${t.tags.join(' ')} ${t.notes}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
    list = list.sort((a, b) =>
      (b.favourite ? 1 : 0) - (a.favourite ? 1 : 0) ||
      (state.sort === 'recent' ? (b.lastUsedAt || 0) - (a.lastUsedAt || 0) || a.name.localeCompare(b.name) : a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
    );
    return list;
  }

  function renderTagFilter() {
    const sel = $('#filter-tag');
    const tags = allTags();
    if (state.tag && !tags.some((t) => t.toLowerCase() === state.tag.toLowerCase())) state.tag = '';
    sel.innerHTML = `<option value="">All tags</option>` + tags.map((t) => `<option value="${esc(t)}">${esc(t)}</option>`).join('');
    sel.value = state.tag;
    sel.disabled = !tags.length;
  }

  function renderList() {
    const list = filtered();
    const ul = $('#tenant-list');
    const openIds = new Set(state.tabs.map((t) => t.tenantId));
    if (state.highlight >= list.length) state.highlight = Math.max(0, list.length - 1);
    if (!state.tenants.length) {
      ul.innerHTML = `<li class="empty">No tenants yet.<br />Click <strong>+ Add tenant</strong> to save your first login.</li>`;
    } else if (!list.length) {
      ul.innerHTML = `<li class="empty">Nothing matches your search.</li>`;
    } else {
      ul.innerHTML = list
        .map(
          (t, i) => `
        <li class="tenant${i === state.highlight && state.query ? ' highlight' : ''}${openIds.has(t.id) ? ' open' : ''}" data-id="${esc(t.id)}" role="option" title="Click to sign in">
          <div class="t-main">
            <div class="t-name">${t.favourite ? '<span class="star" title="Favourite">★</span>' : ''}${esc(t.name)}</div>
            <div class="t-sub">${esc(t.email || t.domain || 'No email saved')}</div>
            ${t.tags.length ? `<div class="tags">${t.tags.map((g) => `<span class="tag">${esc(g)}</span>`).join('')}</div>` : ''}
          </div>
          <div class="t-actions">
            <button class="icon-btn${t.favourite ? ' on' : ''}" data-act="fav" title="${t.favourite ? 'Remove from favourites' : 'Add to favourites (pins it to the top)'}">${icon('star')}</button>
            <button class="icon-btn" data-act="copy-pw" title="Copy password">${icon('key')}</button>
            <button class="icon-btn" data-act="edit" title="Edit">${icon('edit')}</button>
            <button class="icon-btn" data-act="delete" title="Delete">${icon('trash')}</button>
          </div>
        </li>`
        )
        .join('');
    }
    const n = state.tenants.length;
    $('#tenant-count').textContent = `${n} tenant${n === 1 ? '' : 's'}`;
    $('#btn-bin').textContent = state.deleted.length ? `Recycle bin (${state.deleted.length})` : 'Recycle bin';
  }

  $('#tenant-list').addEventListener('click', (e) => {
    const li = e.target.closest('.tenant');
    if (!li) return;
    const id = li.dataset.id;
    const act = e.target.closest('[data-act]');
    if (!act) return openTenant(id);
    e.stopPropagation();
    if (act.dataset.act === 'edit') editTenant(id);
    if (act.dataset.act === 'delete') deleteTenant(id);
    if (act.dataset.act === 'copy-pw') copyField(id, 'password');
    if (act.dataset.act === 'fav') toggleFavourite(id);
  });

  async function openTenant(id) {
    try {
      await call('tabs:open', id);
      await loadTenants(); // updates "recently used"
      renderList();
    } catch (ex) {
      showError(ex);
    }
  }

  async function toggleFavourite(id) {
    const t = state.tenants.find((x) => x.id === id);
    if (!t) return;
    try {
      await call('tenants:update', { id, data: { favourite: !t.favourite } });
      await loadTenants();
      renderList();
      if (!state.activeTabId) renderPage();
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
    const t = state.tenants.find((x) => x.id === id);
    if (!t) return;
    try {
      await call('tenants:remove', id);
      await loadTenants();
      renderAll();
      toast(`"${t.name}" moved to the recycle bin.`, {
        ms: 8000,
        action: {
          label: 'Undo',
          run: async () => {
            await call('tenants:restore', id).catch(showError);
            await loadTenants();
            renderAll();
          },
        },
      });
    } catch (ex) {
      showError(ex);
    }
  }

  async function editTenant(id) {
    let t = { name: '', domain: '', email: '', password: '', tags: [], notes: '', startUrl: '', allowPasskeys: false };
    if (id) {
      try {
        t = await call('tenants:get', id);
      } catch (ex) {
        return showError(ex);
      }
    }
    const saved = await modal(
      `<form autocomplete="off" novalidate>
        <h2>${id ? 'Edit tenant' : 'Add tenant'}</h2>
        <label>Tenant name *<input name="name" maxlength="120" value="${esc(t.name)}" placeholder="e.g. Contoso Ltd" /></label>
        <div class="grid2">
          <label>Admin email<input name="email" type="email" maxlength="320" value="${esc(t.email)}" placeholder="admin@contoso.com" /></label>
          <label>Tenant domain<input name="domain" maxlength="255" value="${esc(t.domain)}" placeholder="contoso.onmicrosoft.com" /></label>
        </div>
        <label>Password
          <div class="pw-row"><input name="password" type="password" value="${esc(t.password)}" />
          <button type="button" class="btn reveal" data-reveal title="Show or hide the password">Show</button></div>
        </label>
        <label>Tags <span class="muted small">(separate with commas)</span><input name="tags" maxlength="300" value="${esc(t.tags.join(', '))}" placeholder="e.g. Retail, Priority" /></label>
        <label class="check"><input type="checkbox" name="allowPasskeys" ${t.allowPasskeys ? 'checked' : ''} />
          <span>Allow passkey / security key sign-in for this tenant</span></label>
        <p class="hint">Leave off unless this admin account uses a passkey or a security key (YubiKey etc.). When off, Windows won't ask "which security key?" when signing in. Authenticator, app codes and text codes work either way.</p>
        <label>Start page <span class="muted small">(leave blank for the Microsoft 365 admin centre)</span>
          <input name="startUrl" maxlength="1000" value="${esc(t.startUrl)}" placeholder="https://admin.microsoft.com" /></label>
        <label>Notes<textarea name="notes" maxlength="20000" placeholder="Anything useful: break-glass details, who to call, licence notes…">${esc(t.notes)}</textarea></label>
        <p class="error" data-err></p>
        <div class="modal-actions"><button type="button" class="btn" data-cancel>Cancel</button>
        <button class="btn primary">${id ? 'Save changes' : 'Add tenant'}</button></div>
      </form>`,
      (root, close) => {
        const form = $('form', root);
        $('[data-reveal]', root).onclick = (e) => {
          const box = form.elements.password;
          const showing = box.type === 'password';
          box.type = showing ? 'text' : 'password';
          e.currentTarget.textContent = showing ? 'Hide' : 'Show';
        };
        form.onsubmit = async (e) => {
          e.preventDefault();
          const err = $('[data-err]', root);
          const startUrl = form.elements.startUrl.value.trim();
          if (startUrl && !/^https:\/\/[^\s]+$/i.test(startUrl)) {
            err.textContent = 'The start page must be a web address beginning with https://';
            return;
          }
          const data = {
            name: form.elements.name.value,
            email: form.elements.email.value,
            domain: form.elements.domain.value,
            password: form.elements.password.value,
            tags: form.elements.tags.value,
            startUrl,
            notes: form.elements.notes.value,
            allowPasskeys: form.elements.allowPasskeys.checked,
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
      renderAll();
      toast(id ? 'Changes saved.' : `"${saved.name}" added.`);
    }
  }

  $('#btn-add').onclick = () => editTenant(null);

  // ---- search & keyboard
  const search = $('#search');
  search.addEventListener('input', () => {
    state.query = search.value;
    state.highlight = 0;
    renderList();
  });
  search.addEventListener('keydown', (e) => {
    const list = filtered();
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      state.highlight = Math.min(list.length - 1, state.highlight + 1);
      renderList();
      scrollHighlight();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      state.highlight = Math.max(0, state.highlight - 1);
      renderList();
      scrollHighlight();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const t = list[state.query ? state.highlight : 0];
      if (t && (state.query || list.length === 1)) openTenant(t.id);
    } else if (e.key === 'Escape') {
      search.value = '';
      state.query = '';
      renderList();
    }
  });
  function scrollHighlight() {
    const el = $('.tenant.highlight');
    if (el) el.scrollIntoView({ block: 'nearest' });
  }
  $('#filter-tag').onchange = (e) => {
    state.tag = e.target.value;
    renderList();
  };
  $('#sort').onchange = (e) => {
    state.sort = e.target.value;
    renderList();
  };

  document.addEventListener('keydown', (e) => {
    if ($('#screen-main').hidden || openModals) return;
    const k = e.key.toLowerCase();
    if (e.ctrlKey && k === 'k') {
      e.preventDefault();
      focusSearch();
    } else if (e.ctrlKey && k === 'f') {
      e.preventDefault();
      if (state.activeTabId) openFind(state.activeTabId);
      else focusSearch();
    } else if (e.ctrlKey && state.activeTabId && (k === '=' || k === '+' || k === '-' || k === '0')) {
      e.preventDefault();
      call('tabs:zoom', { id: state.activeTabId, action: k === '0' ? 'reset' : k === '-' ? 'out' : 'in' }).catch(showError);
    } else if (e.ctrlKey && k === 'b') {
      e.preventDefault();
      toggleSidebar();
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

  function focusSearch() {
    setSidebar(true);
    search.focus();
    search.select();
  }

  // ---- show / hide the tenant list
  function setSidebar(show) {
    document.body.classList.toggle('sidebar-hidden', !show);
    $('#btn-sidebar').title = show ? 'Hide the tenant list (Ctrl+B)' : 'Show the tenant list (Ctrl+B)';
    try {
      localStorage.setItem('tenanthop.sidebar', show ? 'shown' : 'hidden');
    } catch {
      /* not essential */
    }
    // Move any messages to wherever they can be seen.
    const from = show ? $('#toast-bar') : $('#toasts');
    const to = show ? $('#toasts') : $('#toast-bar');
    while (from.firstChild) to.appendChild(from.firstChild);
    while (to.children.length > (show ? 3 : 1)) to.firstElementChild.remove();
    requestAnimationFrame(sendBounds);
  }
  function toggleSidebar() {
    setSidebar(document.body.classList.contains('sidebar-hidden'));
  }
  $('#btn-sidebar').innerHTML = icon('sidebar');
  $('#btn-sidebar').onclick = toggleSidebar;
  try {
    if (localStorage.getItem('tenanthop.sidebar') === 'hidden') document.body.classList.add('sidebar-hidden');
  } catch {
    /* not essential */
  }
  api.on('ui:toggle-sidebar', toggleSidebar);
  $('#tb-fullscreen').innerHTML = icon('expand');
  $('#tb-fullscreen').onclick = () => call('win:fullscreen').catch(showError);

  // ------------------------------------------------------------ tabs

  function activeTab() {
    return state.tabs.find((t) => t.id === state.activeTabId) || null;
  }

  function renderTabs() {
    const strip = $('#tabstrip');
    const homeActive = !state.activeTabId;
    strip.innerHTML =
      `<div class="tab home${homeActive ? ' active' : ''}" data-tab="" role="tab" title="Home"><span class="tab-label">Home</span></div>` +
      state.tabs
        .map(
          (t) => `<div class="tab${t.id === state.activeTabId ? ' active' : ''}" data-tab="${esc(t.id)}" role="tab" title="${esc(t.name)}${t.pageTitle ? ' — ' + esc(t.pageTitle) : ''}">
            ${t.loading ? '<span class="spinner"></span>' : ''}
            <span class="tab-label">${esc(t.name)}${t.isChild ? ' ↗' : ''}</span>
            <button class="icon-btn tab-close" data-close="${esc(t.id)}" title="Close tab (Ctrl+W) and clear its sign-in">${icon('close')}</button>
          </div>`
        )
        .join('');

    const t = activeTab();
    $('#toolbar').hidden = !t;
    $('#signin-hint').hidden = !(t && t.onSignInPage && !t.covered);
    if (t) {
      $('[data-nav=back]').disabled = !t.canBack;
      $('[data-nav=forward]').disabled = !t.canForward;
      $('#address').textContent = t.url;
      $('#address').title = t.url;
      const tenant = state.tenants.find((x) => x.id === t.tenantId);
      $('#tb-copy-pw').disabled = !tenant || !tenant.hasPassword;
      $('#tb-copy-email').disabled = !tenant || !tenant.email;
      $('#tb-notes').disabled = !tenant || !tenant.notes;
      $('#tb-signin').disabled = !tenant || !tenant.email || t.covered;
      $('#tb-zoom').hidden = t.zoomPercent === 100;
      $('#tb-zoom').textContent = `${t.zoomPercent}%`;
    }
    if (state.findTabId && state.findTabId !== state.activeTabId) closeFind();
    renderNotes();
  }

  function renderNotes() {
    const t = activeTab();
    const tenant = t && state.tenants.find((x) => x.id === t.tenantId);
    const show = !!(state.notesOpen && tenant && tenant.notes);
    $('#notes-panel').hidden = !show;
    if (show) $('#notes-body').textContent = tenant.notes;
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

  $$('[data-nav]').forEach((b) => {
    b.innerHTML = icon(b.dataset.nav);
    b.onclick = () => state.activeTabId && call('tabs:nav', { id: state.activeTabId, action: b.dataset.nav }).catch(showError);
  });
  $('#tb-copy-email').onclick = () => activeTab() && copyField(activeTab().tenantId, 'email');
  $('#tb-zoom').onclick = () => state.activeTabId && call('tabs:zoom', { id: state.activeTabId, action: 'reset' }).catch(showError);
  $('#tb-signin').onclick = async () => {
    const t = activeTab();
    if (!t) return;
    const ok = await confirmBox(
      'Sign in again?',
      `This signs <strong>${esc(t.name)}</strong> out completely (including any ↗ tabs for it) and signs back in with the saved email and password. You'll need to do the 2FA step again.`,
      'Sign in again'
    );
    if (ok) call('tabs:signInAgain', t.id).catch(showError);
  };
  $('#tb-portals').onclick = (e) => {
    if (!state.activeTabId) return;
    const r = e.currentTarget.getBoundingClientRect();
    call('tabs:portals', { id: state.activeTabId, x: r.left, y: r.bottom + 2 }).catch(showError);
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

  // ---- update banner
  function renderUpdate() {
    const u = state.app && state.app.update;
    $('#update-banner').hidden = !u;
    if (!u || state.updating) return;
    $('#update-text').textContent = `TenantHop ${u.version} is available`;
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
    showProgress('Downloading update… 0%', 0);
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
    else showProgress(`Downloading update… ${percent}%`, percent);
  });

  // ---- what's new (once, after an update)
  function whatsNewHtml(entries) {
    return entries
      .map(
        (e) => `<h3>Version ${esc(e.version)}</h3><ul>${e.changes.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>`
      )
      .join('');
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
  api.on('app:update', (u) => {
    if (state.app) state.app.update = u;
    renderUpdate();
  });
  $('#tb-copy-pw').onclick = () => activeTab() && copyField(activeTab().tenantId, 'password');
  $('#tb-notes').onclick = () => {
    state.notesOpen = !state.notesOpen;
    renderNotes();
  };
  $('#notes-close').innerHTML = icon('close');
  $('#notes-close').onclick = () => {
    state.notesOpen = false;
    renderNotes();
  };

  api.on('tabs:changed', ({ tabs, activeTabId }) => {
    const cameHome = !activeTabId && state.activeTabId;
    state.tabs = tabs;
    state.activeTabId = activeTabId;
    renderTabs();
    renderList();
    const t = activeTab();
    if (t && t.covered) renderCover(t);
    else if (cameHome) renderPage();
    if (!t || !t.covered) state.coverFor = null;
  });

  // Shown instead of the page while TenantHop types the email and password.
  function renderCover(t) {
    if (state.coverFor === t.id) return; // already showing; don't restart the animation
    state.coverFor = t.id;
    const el = $('#page');
    el.innerHTML = `
      <div class="cover">
        <div class="spinner big"></div>
        <h2>Signing in to ${esc(t.name)}</h2>
        <p class="muted">Entering the email and password for you. The page will appear when it's time for your 2FA.</p>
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

  // ------------------------------------------------------------ home tab pages

  function goPage(page) {
    state.page = page;
    selectTab(null);
    renderPage();
  }

  function renderPage() {
    state.coverFor = null;
    const el = $('#page');
    if (state.page === 'bin') return renderBin(el);
    if (state.page === 'settings') return renderSettings(el);
    renderHome(el);
  }

  function renderHome(el) {
    const recent = [...state.tenants]
      .filter((t) => t.lastUsedAt)
      .sort((a, b) => b.lastUsedAt - a.lastUsedAt)
      .slice(0, 6);
    el.innerHTML = `
      <h2>Pick a tenant to sign in</h2>
      <p class="muted">Click a tenant on the left (or search and press Enter). It opens in its own private tab and fills in the email and password for you. You just complete the 2FA step.</p>
      ${
        recent.length
          ? `<h3>Recently used</h3><div class="cards">${recent
              .map((t) => `<button class="mini" data-open="${esc(t.id)}"><div class="t-name">${esc(t.name)}</div><div class="t-sub">${esc(t.email || t.domain)}</div><div class="t-sub">${esc(fmtDate(t.lastUsedAt))}</div></button>`)
              .join('')}</div>`
          : ''
      }
      <h3>Good to know</h3>
      <ul class="keys">
        <li>Each tab is completely separate. Closing a tab wipes its cookies and sign-in, so the next tenant always starts clean.</li>
        <li>You can have several tenants open at once, each in its own tab.</li>
        <li>Links that open a new window (like the Exchange admin centre) open as an extra tab for the same tenant, marked ↗.</li>
      </ul>
      <h3>Shortcuts</h3>
      <ul class="keys">
        <li><kbd>Ctrl</kbd>+<kbd>K</kbd> search tenants, then <kbd>↑</kbd> <kbd>↓</kbd> and <kbd>Enter</kbd> to open</li>
        <li><kbd>Ctrl</kbd>+<kbd>B</kbd> hide or show this tenant list, <kbd>F11</kbd> full screen</li>
        <li><kbd>Ctrl</kbd>+<kbd>F</kbd> find on the page, <kbd>Ctrl</kbd>+<kbd>+</kbd> / <kbd>-</kbd> / <kbd>0</kbd> zoom in, out, reset</li>
        <li><kbd>Ctrl</kbd>+<kbd>N</kbd> add a tenant</li>
        <li><kbd>Ctrl</kbd>+<kbd>Tab</kbd> next tab, <kbd>Ctrl</kbd>+<kbd>W</kbd> close tab, <kbd>F5</kbd> reload</li>
      </ul>`;
    $$('[data-open]', el).forEach((b) => (b.onclick = () => openTenant(b.dataset.open)));
  }

  function renderBin(el) {
    const items = [...state.deleted].sort((a, b) => b.deletedAt - a.deletedAt);
    el.innerHTML = `
      <div class="page-head"><h2>Recycle bin</h2>
        <div class="row"><button class="btn" data-back>Back</button>
        <button class="btn danger" data-empty ${items.length ? '' : 'disabled'}>Empty recycle bin</button></div></div>
      <p class="muted mt10">Deleted tenants stay here for 30 days, then they are removed for good.</p>
      ${
        items.length
          ? `<table><thead><tr><th>Tenant</th><th>Deleted</th><th>Removed in</th><th></th></tr></thead><tbody>
          ${items
            .map(
              (t) => `<tr><td><strong>${esc(t.name)}</strong><div class="t-sub">${esc(t.email || t.domain)}</div></td>
              <td>${esc(fmtDate(t.deletedAt))}</td><td>${daysLeft(t.purgeAt)} days</td>
              <td class="actions"><button class="btn small" data-restore="${esc(t.id)}">Restore</button>
              <button class="btn small" data-purge="${esc(t.id)}">Delete forever</button></td></tr>`
            )
            .join('')}</tbody></table>`
          : '<p class="empty">The recycle bin is empty.</p>'
      }`;
    $('[data-back]', el).onclick = () => goPage('home');
    $$('[data-restore]', el).forEach(
      (b) =>
        (b.onclick = async () => {
          await call('tenants:restore', b.dataset.restore).catch(showError);
          await loadTenants();
          renderAll();
          toast('Tenant restored.');
        })
    );
    $$('[data-purge]', el).forEach(
      (b) =>
        (b.onclick = async () => {
          if (!(await confirmBox('Delete forever?', 'This tenant and its saved password will be removed permanently. This cannot be undone.', 'Delete forever', true))) return;
          await call('tenants:purge', b.dataset.purge).catch(showError);
          await loadTenants();
          renderAll();
        })
    );
    $('[data-empty]', el).onclick = async () => {
      if (!(await confirmBox('Empty the recycle bin?', `${items.length} tenant(s) will be removed permanently. This cannot be undone.`, 'Empty recycle bin', true))) return;
      await call('tenants:emptyBin').catch(showError);
      await loadTenants();
      renderAll();
    };
  }

  async function renderSettings(el) {
    const a = state.app;
    let backups = { dir: a.backupDir, items: [] };
    try {
      backups = await call('backups:list');
    } catch (ex) {
      showError(ex);
    }
    if (state.page !== 'settings' || state.activeTabId) return; // user moved on meanwhile
    el.innerHTML = `
      <div class="page-head"><h2>Settings</h2><button class="btn" data-back>Back</button></div>

      <div class="section"><h3>Appearance</h3>
        <div class="seg" data-theme-seg>
          ${['system', 'light', 'dark'].map((t) => `<button data-theme="${t}" class="${a.theme === t ? 'on' : ''}">${t === 'system' ? 'Match system' : t[0].toUpperCase() + t.slice(1)}</button>`).join('')}
        </div>
      </div>

      <div class="section"><h3>Security</h3>
        ${
          a.needsPassword
            ? `<p>TenantHop asks for your app password when it opens.</p>
               <div class="row"><button class="btn" data-pw-change>Change app password</button>
               ${a.osProtection ? '<button class="btn" data-pw-remove>Stop asking for a password</button>' : ''}</div>
               <div class="row"><label class="check flat">Lock automatically after
                 <select data-autolock class="autow">${[0, 5, 10, 15, 30, 60]
                   .map((m) => `<option value="${m}" ${Number(a.autoLockMinutes) === m ? 'selected' : ''}>${m ? m + ' minutes idle' : 'Never'}</option>`)
                   .join('')}</select></label></div>`
            : `<p>Your logins are encrypted and locked to this ${a.platform === 'win32' ? 'Windows' : ''} user account. Anyone signed in as you can open TenantHop.</p>
               <button class="btn" data-pw-set>Also require an app password</button>`
        }
        <div class="row mt10"><label class="check flat">Close tenant tabs left unused for
          <select data-idle class="autow">${[0, 1, 2, 4, 8]
            .map((h) => `<option value="${h}" ${Number(a.idleCloseHours) === h ? 'selected' : ''}>${h ? h + (h === 1 ? ' hour' : ' hours') : 'Never close them'}</option>`)
            .join('')}</select></label></div>
        <p class="hint mt8">A forgotten signed-in admin tab is a risk. Closing it also clears its sign-in. A tenant only closes when none of its tabs (including ↗ tabs) has been used for that long.</p>
        <p class="hint">Passkeys and security keys are now set per tenant: edit a tenant and tick "Allow passkey / security key sign-in".</p>
      </div>

      <div class="section"><h3>Import and export</h3>
        <div class="row">
          <button class="btn" data-import>Import…</button>
          <button class="btn" data-export-enc>Export (encrypted)…</button>
          <button class="btn" data-export-csv>Export as spreadsheet (CSV)…</button>
        </div>
        <p class="hint mt8">Import accepts TenantHop exports and CSV files with columns like name, email, password, domain, tags, notes. Tenants that are already saved are skipped.</p>
      </div>

      <div class="section"><h3>Backups</h3>
        <p class="muted">A backup is made after setup and then once a week. The 6 newest are kept. Backups stay encrypted and can only be restored on this computer and user account. To move to another computer, use an encrypted export.</p>
        <p class="mono small">${esc(backups.dir)}</p>
        <div class="row"><button class="btn" data-bk-now>Back up now</button><button class="btn" data-bk-open>Open folder</button><button class="btn" data-bk-change>Change folder…</button></div>
        ${
          backups.items.length
            ? `<table class="mt10"><thead><tr><th>Backup</th><th>Type</th><th></th></tr></thead><tbody>${backups.items
                .map((b) => `<tr><td>${esc(fmtDate(b.created))}</td><td>${esc(b.reason || '')}</td><td class="actions"><button class="btn small" data-bk-restore="${esc(b.file)}">Restore</button></td></tr>`)
                .join('')}</tbody></table>`
            : '<p class="hint mt8">No backups yet.</p>'
        }
      </div>

      <div class="section"><h3>About</h3>
        <p>TenantHop ${esc(a.version)}${a.update ? ` · <strong>version ${esc(a.update.version)} is available</strong>` : ''}</p>
        <div class="row"><label class="check flat"><input type="checkbox" data-upd ${a.checkUpdates ? 'checked' : ''} /> Check for new versions automatically</label>
          <button class="btn small" data-upd-now>Check now</button>
          <button class="btn small" data-changelog>What's new</button></div>
        <p class="hint mt8">Everything stays on this computer: no accounts and no tracking. TenantHop only talks to Microsoft's sign-in and admin pages and, if update checks are on, reads the public release list on GitHub twice a day.</p>
        <p class="mono small">Data folder: ${esc(a.dataDir)}</p>
      </div>`;

    $('[data-back]', el).onclick = () => goPage('home');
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
    $('[data-changelog]', el).onclick = async () => {
      try {
        const log = await call('app:changelog');
        const current = log.filter((e) => !isNewerVersion(e.version, a.version));
        await showWhatsNew({ version: a.version, entries: current.slice(0, 6) });
      } catch (ex) {
        showError(ex);
      }
    };
    $('[data-upd-now]', el).onclick = async () => {
      try {
        const u = await call('app:checkUpdates');
        state.app.update = u;
        renderUpdate();
        toast(u ? `Version ${u.version} is available. Use the button at the top of the tenant list.` : "You're on the latest version.");
        renderPage();
      } catch (ex) {
        showError(ex);
      }
    };
    const autoLock = $('[data-autolock]', el);
    if (autoLock)
      autoLock.onchange = async () => {
        state.app.autoLockMinutes = await call('settings:autoLock', Number(autoLock.value)).catch(showError);
      };

    $('[data-import]', el).onclick = importFlow;
    $('[data-export-enc]', el).onclick = async () => {
      const pw = await passwordBox({ title: 'Encrypted export', text: 'Choose a password for the export file. You will need it to import the file later.', label: 'Export password', confirm: true, min: 8, okLabel: 'Choose where to save' });
      if (pw === null) return;
      try {
        const file = await call('data:exportEncrypted', pw);
        if (file) toast('Encrypted export saved.');
      } catch (ex) {
        showError(ex);
      }
    };
    $('[data-export-csv]', el).onclick = async () => {
      const ok = await confirmBox(
        'Export as spreadsheet?',
        '<strong>The CSV file is NOT encrypted.</strong> Anyone who opens it can read every password. Delete it as soon as you no longer need it.',
        'I understand, export',
        true
      );
      if (!ok) return;
      try {
        const file = await call('data:exportCSV');
        if (file) toast('Spreadsheet saved. Remember to delete it when done.');
      } catch (ex) {
        showError(ex);
      }
    };

    $('[data-bk-now]', el).onclick = async () => {
      try {
        await call('backups:now');
        toast('Backup made.');
        renderPage();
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
          renderPage();
        }
      } catch (ex) {
        showError(ex);
      }
    };
    $$('[data-bk-restore]', el).forEach(
      (b) =>
        (b.onclick = async () => {
          const ok = await confirmBox('Restore this backup?', 'All open tenant tabs will close and your current saved logins will be replaced by the ones in this backup. A copy of the current data is kept as "before-restore.json" in the data folder.', 'Restore', true);
          if (!ok) return;
          try {
            state.app = await call('backups:restore', b.dataset.bkRestore);
            toast('Backup restored.');
            state.page = 'home';
            applyAppState();
          } catch (ex) {
            showError(ex);
            await refreshState().catch(() => {});
          }
        })
    );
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
    let password;
    if (picked.format === 'encrypted') {
      let result = null;
      password = await passwordBox({
        title: 'Import encrypted export',
        text: `Enter the password that was used when <strong>${esc(picked.file)}</strong> was exported.`,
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
    toast(`Imported ${r.added} tenant${r.added === 1 ? '' : 's'}${r.skipped ? `, skipped ${r.skipped} already saved or without a name` : ''}.`, { ms: 8000 });
  }

  $('#btn-bin').onclick = () => goPage('bin');
  $('#btn-settings').innerHTML = icon('gear');
  $('#btn-settings').onclick = () => goPage('settings');
  $('#btn-lock').innerHTML = icon('lock');
  $('#btn-lock').onclick = () =>
    call('vault:lock')
      .then((s) => {
        state.app = s;
        applyAppState();
      })
      .catch(showError);

  // ------------------------------------------------------------ theme

  function renderThemeButton() {
    const t = state.app.theme;
    const b = $('#btn-theme');
    b.innerHTML = icon(t === 'light' ? 'sun' : t === 'dark' ? 'moon' : 'auto');
    b.title = `Theme: ${t === 'system' ? 'match system' : t} (click to change)`;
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

  // ------------------------------------------------------------ events from main

  api.on('app:locked', () => {
    // Close any open dialogs, then show the lock screen.
    $('#modal-root').innerHTML = '';
    openModals = 0;
    state.tenants = [];
    state.deleted = [];
    refreshState().catch(showError);
  });
  api.on('ui:toast', ({ kind, text }) => toast(text, { kind }));
  api.on('ui:focus-search', () => focusSearch());
  api.on('backups:changed', () => {
    if (state.page === 'settings' && !state.activeTabId) renderPage();
  });

  function renderAll() {
    renderTagFilter();
    renderList();
    renderTabs();
    if (!state.activeTabId) renderPage();
  }

  refreshState().catch((ex) => {
    document.body.textContent = friendly(ex);
  });
})();
