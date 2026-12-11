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
    FULL_EXPORT_DAMAGED: "This export file is damaged or was changed, so it can't be imported. Nothing was changed.",
    FULL_EXPORT_INCOMPLETE: "This export file isn't complete (it may not have finished saving or copying). Nothing was changed.",
    FULL_EXPORT_NEWER: 'This export was made by a newer version of TenantHop. Update TenantHop, then import it.',
    PASSWORD_REQUIRED: 'A password is needed.',
    APP_PASSWORD_SHORT: 'The app password must be at least 8 characters.',
    EXPORT_PASSWORD_SHORT: 'The export password must be at least 8 characters.',
    OS_KEY_MISMATCH: "Your saved logins can't be opened with this computer's protection.",
    BACKUP_OTHER_COMPUTER: 'That backup is from another computer or user account, so it can\'t be opened here. To move logins between computers, use an encrypted export.',
    CORRUPT_DATA: 'The file is damaged or is not a TenantHop file.',
    DECRYPT_FAILED: 'The file could not be decrypted.',
    UNKNOWN_FORMAT: 'This file is not a TenantHop export, a CSV spreadsheet or a Bitwarden export.',
    BITWARDEN_ENCRYPTED: "That Bitwarden export is encrypted, so TenantHop can't read it. In Bitwarden, export again as .json or .csv (not the encrypted kind).",
    CSV_NO_HEADER: 'The spreadsheet needs a header row with at least a "name" or "email" column.',
    NOTHING_TO_COPY: 'There is nothing saved in that field.',
    FOLDER_NOT_WRITABLE: 'TenantHop cannot save files in that folder.',
    FILE_TOO_BIG: 'That file is too big to import.',
    LOCKED: 'TenantHop is locked.',
    NOT_FOUND: 'That tenant no longer exists.',
    BAD_DOMAIN: 'Enter a domain such as contoso.com or contoso.onmicrosoft.com.',
    LOOKUP_FAILED: "Couldn't reach Microsoft to look up the tenant. Check your internet connection.",
    UPDATE_DOWNLOAD_FAILED: "The update didn't download completely. Check your internet connection and try again.",
    UPDATE_CHECKSUM_FAILED: "The downloaded update didn't match the file GitHub published, so it wasn't installed. Try again later.",
    UPDATE_INSTALL_FAILED: "The update couldn't be installed. You can download it from the Releases page instead.",
    NO_UPDATE: 'There is no update to install.',
    UPDATE_CHECK_FAILED: "Couldn't check for updates. This computer may be offline, or GitHub may be busy. Try again later.",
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
    REPORT_TOO_OLD: 'That report is too old to have security checks. Run the report again.',
    REPORT_FAILED: "The report couldn't be made.",
    REPORT_WRONG_TENANT: "The report stopped, to avoid reading the wrong organisation.",
    ACCOUNT_NOT_FOUND: 'That account is no longer saved with this tenant.',
    PS_NOT_FOUND: "PowerShell wasn't found on this computer. Windows has it built in; on Linux, install PowerShell (pwsh).",
    PS_BAD_PATH: "PowerShell can't be started from this computer's temporary folder (its path has an unusual character). Use Copy script and paste it into PowerShell instead.",
    PS_NO_TERMINAL: "No terminal app was found to open PowerShell in. Use Copy script and paste it into PowerShell yourself.",
    PS_BAD_INPUT: 'Check the details and try again.',
    BAD_INPUT: 'Check the details and try again.',
    PS_UNCLEAR: "TenantHop can't tell which organisation this tenant is. Add its domain or tenant ID in Edit.",
  };

  class AppError extends Error {}

  async function call(name, arg) {
    const res = await api[name](arg);
    if (!res || !res.ok) {
      const err = new AppError(res ? res.error : 'UNKNOWN');
      if (res && res.detail) err.detail = res.detail;
      throw err;
    }
    return res.data;
  }

  function friendly(err) {
    const code = err && err.message ? err.message : String(err);
    if (err && err.detail) return err.detail;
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

  function daysSince(ms) {
    return Math.max(0, Math.floor((Date.now() - ms) / 864e5));
  }

  function shortDate(ms) {
    const d = new Date(ms);
    return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
  }

  // ---- accounts (a tenant can have several: global admin, break-glass, a shared mailbox login...)

  function accountsOf(t) {
    return (t && t.accounts) || [];
  }

  function accountName(a) {
    return (a && (a.label || a.email)) || 'Account';
  }

  // The tab's account; no id means the main one. An account that was removed gives null.
  function accountOf(tenant, accountId) {
    const list = accountsOf(tenant);
    if (accountId) return list.find((a) => a.id === accountId) || null;
    return list[0] || null;
  }

  // "Password saved 40 days ago" / "at least 40 days ago" (saved before TenantHop kept track).
  function passwordAge(a) {
    if (!a || !a.hasPassword || !a.pwSince) return null;
    const days = daysSince(a.pwSince);
    return { days, exact: a.pwExact !== false, text: `${a.pwExact === false ? 'at least ' : ''}${days === 0 ? 'today' : days === 1 ? '1 day' : `${days} days`}` };
  }

  function passwordIsOld(a) {
    const limit = Number(state.app && state.app.passwordDays) || 0;
    const age = passwordAge(a);
    return !!(limit && age && a.method !== 'passkey' && age.days >= limit);
  }

  // ---- health badges (from the tenant's newest report and its saved passwords)

  const REPORT_OLD_DAYS = 30;
  const SOON_DAYS = 30;

  function latestReportFor(id) {
    return state.reports.find((r) => r.tenantId === id && !r.unreadable) || null;
  }

  /** [{ level: 'bad'|'warn'|'info'|'ok', text, title }] most important first */
  function healthOf(t) {
    const out = [];
    const r = latestReportFor(t.id);
    const s = (r && r.summary) || {};
    // Two saved tenants with one tenant ID: one of them is wrong (e.g. a lookup by an MSP's email).
    if (t.tenantId) {
      const twins = state.tenants.filter((x) => x.id !== t.id && x.tenantId && x.tenantId.toLowerCase() === t.tenantId.toLowerCase());
      if (twins.length) {
        out.push({ level: 'bad', text: 'Same tenant ID as another', title: `${twins.map((x) => x.name).join(', ')} ${twins.length === 1 ? 'has' : 'have'} the same tenant ID. Only one can be right: check the domain and tenant ID in Edit, and clear the wrong one.` });
      }
    }
    if (s.urgent && s.urgent.length) out.push({ level: 'bad', text: `${s.urgent.length} change${s.urgent.length === 1 ? '' : 's'} to check`, title: `${s.urgent.join('\n')}\n\nChanges like these are often a sign that someone else got into an account. Check each one was meant to happen. Click to see them in the report.`, part: 'changes' });
    if (s.expired && s.expired.length) out.push({ level: 'bad', text: 'Licence expired', title: `Expired or suspended, so people with it have lost what it gives them: ${s.expired.join(', ')}. Click to see it in the report.`, part: 'licences' });
    if (s.lapsing && s.lapsing.length) out.push({ level: 'warn', text: 'Licence lapsing', title: `Not renewed. It still works for now (Microsoft's grace period), then it's turned off: ${s.lapsing.join(', ')}. Click to see it in the report.`, part: 'licences' });
    if (s.mail && s.mail.fix) {
      out.push({ level: 'bad', text: `${s.mail.fix} mail domain${s.mail.fix === 1 ? '' : 's'} to fix`, title: `Needs fixing: ${(s.mail.fixDomains || []).join(', ')}. Open the report's Mail settings tab, or use Mail check.`, part: 'mail' });
    }
    if (s.score) {
      const pct = s.score.pct;
      out.push({ level: pct < 40 ? 'bad' : pct < 60 ? 'warn' : 'ok', text: `Score ${pct}%`, title: `Microsoft Secure Score: ${s.score.current} of ${s.score.max} on ${shortDate(r.createdAt)}. Higher is better. Click to open the report.`, part: 'overview' });
    }
    const soon = (x) => x && x.at - Date.now() <= SOON_DAYS * 864e5 && x.at >= Date.now() - 864e5;
    if (soon(s.trial)) out.push({ level: 'warn', text: `Trial ends ${shortDate(s.trial.at)}`, title: `${s.trial.name} is a free trial that ends on ${shortDate(s.trial.at)} unless it's bought. Click to see it in the report.`, part: 'licences' });
    if (soon(s.renewal)) out.push({ level: 'info', text: `Renews ${shortDate(s.renewal.at)}`, title: `${s.renewal.name} renews or ends on ${shortDate(s.renewal.at)}. The Renewals tab in Overview shows whether auto-renew is on.`, part: 'licences' });
    const old = accountsOf(t).filter(passwordIsOld);
    if (old.length) {
      const oldest = Math.max(...old.map((a) => passwordAge(a).days));
      out.push({ level: 'warn', text: `Password ${oldest} days old`, title: `${old.map((a) => `${accountName(a)}: saved ${passwordAge(a).text} ago`).join('\n')}\n\nTime to change it. Settings sets how old counts as old.` });
    }
    if (r && daysSince(r.createdAt) > REPORT_OLD_DAYS) out.push({ level: 'info', text: `Report ${daysSince(r.createdAt)} days old`, title: `The newest report is from ${shortDate(r.createdAt)}, so its figures may be out of date. Run the report again to refresh them.` });
    const order = { bad: 0, warn: 1, info: 2, ok: 3 };
    return out.sort((a, b) => order[a.level] - order[b.level]);
  }

  function badgesHtml(list, { limit = 99, reportId = '' } = {}) {
    const shown = list.slice(0, limit);
    const more = list.length - shown.length;
    return (
      shown
        .map((b) =>
          reportId && b.part
            ? `<button class="hb ${b.level}" title="${esc(b.title)}" data-ropen="${esc(reportId)}" data-part="${esc(b.part)}">${esc(b.text)}</button>`
            : `<span class="hb ${b.level}" title="${esc(b.title)}">${esc(b.text)}</span>`
        )
        .join('') + (more > 0 ? `<span class="more" title="${esc(list.slice(limit).map((b) => b.text).join('\n'))}">+${more}</span>` : '')
    );
  }

  const ICONS = {
    back: '<path d="M15 18l-6-6 6-6"/>',
    panel: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/>',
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
    alert: '<path d="M12 3l9.5 17h-19z"/><path d="M12 10v4M12 17.5v.01"/>',
    terminal: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9l3 3-3 3M12 15h5"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13"/><path d="M3.5 6h.01M3.5 12h.01M3.5 18h.01"/>',
    cards: '<rect x="3" y="4" width="8" height="16" rx="1.5"/><rect x="13" y="4" width="8" height="16" rx="1.5"/>',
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

  // The tenant list's look is remembered on this computer (nothing secret in it).
  const VIEWS = ['list', 'cards', 'icons'];
  function savedView() {
    try {
      const v = localStorage.getItem('tenanthop.view');
      return VIEWS.includes(v) ? v : 'list';
    } catch {
      return 'list';
    }
  }
  function setView(v) {
    if (!VIEWS.includes(v)) return;
    state.view = v;
    try {
      localStorage.setItem('tenanthop.view', v);
    } catch {
      /* not kept: fine */
    }
    renderViewSwitch();
    renderTable();
  }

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
    view: savedView(), // list | cards | icons
    selectedId: null,
    picked: new Set(), // several tenants selected with Ctrl+click / Shift+click (empty: just selectedId)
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
  // Tick boxes: resolves to { key: true|false } for each item, or null when cancelled.
  function choicesBox({ title, text = '', items, okLabel = 'OK' }) {
    return modal(
      `<form novalidate><h2>${esc(title)}</h2>${text ? `<p class="muted">${text}</p>` : ''}
        <div class="choices">${items
          .map((x) => `<label class="check"><input type="checkbox" name="${esc(x.key)}" ${x.checked !== false ? 'checked' : ''} ${x.disabled ? 'disabled' : ''} /><span>${esc(x.label)}${x.hint ? `<br><span class="muted small">${esc(x.hint)}</span>` : ''}</span></label>`)
          .join('')}</div>
        <p class="error" data-err></p>
        <div class="modal-actions"><button type="button" class="btn" data-cancel>Cancel</button>
        <button class="btn primary">${esc(okLabel)}</button></div></form>`,
      (root, close) => {
        const form = $('form', root);
        form.onsubmit = (e) => {
          e.preventDefault();
          const out = {};
          for (const x of items) out[x.key] = !x.disabled && form.elements[x.key].checked;
          if (!Object.values(out).some(Boolean)) return ($('[data-err]', root).textContent = 'Tick at least one.');
          close(out);
        };
      }
    );
  }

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
        // Open on the Overview (once there's a report to show), unless set to the tenant list.
        if (!state.started) {
          state.started = true;
          if (startPage() !== 'tenants' && state.reports.some((r) => !r.unreadable) && state.page === 'tenants') state.page = startPage();
        }
        renderAll();
        sendBounds();
        weeklyAuto();
        call('reports:rebuildOld').catch(() => {});
      })
      .catch(showError);
  }

  function startPage(next) {
    try {
      if (next) localStorage.setItem('tenanthop.start', next);
      const v = localStorage.getItem('tenanthop.start');
      return v === 'tenants' || v === 'overview' ? v : 'todo';
    } catch {
      return 'todo';
    }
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

  // A tenant's main tab (not its ↗ extra tabs), if it is open. With an account: that account's tab.
  function tabForTenant(id, accountId) {
    const list = state.tabs.filter((t) => t.tenantId === id && !t.isChild && (!accountId || t.accountId === accountId));
    return list.sort((a, b) => (b.lastUsed || 0) - (a.lastUsed || 0))[0] || null;
  }

  function openTabsOf(id) {
    return state.tabs.filter((t) => t.tenantId === id && !t.isChild);
  }

  function tabStatus(tab, tenant) {
    if (!tab) return { key: 'none', cls: 'st-none', text: 'Not open' };
    if (tab.covered) return { key: 'wait', cls: 'st-wait', text: 'Signing in' };
    if (tab.onSignInPage) {
      const a = accountOf(tenant, tab.accountId);
      return { key: 'wait', cls: 'st-wait', text: tab.passkey ? 'Waiting for passkey' : a && a.hasPassword ? 'Waiting for 2FA' : 'Waiting for sign-in' };
    }
    return { key: 'live', cls: 'st-live', text: 'Signed in' };
  }

  // { cls, text } for the Status column, palette and status bar. Several accounts open: the best one.
  function tenantStatus(t) {
    const open = openTabsOf(t.id);
    if (!open.length) return tabStatus(null, t);
    const order = { live: 0, wait: 1, none: 2 };
    const best = open.map((x) => tabStatus(x, t)).sort((a, b) => order[a.key] - order[b.key])[0];
    return open.length > 1 ? { ...best, text: `${best.text} (${open.length} accounts)` } : best;
  }

  function filtered() {
    const words = state.query.toLowerCase().split(/\s+/).filter(Boolean);
    const list = state.tenants.filter((t) => {
      if (state.tag && !t.tags.some((x) => x.toLowerCase() === state.tag.toLowerCase())) return false;
      if (!words.length) return true;
      const hay = `${t.name} ${domainsOf(t).join(' ')} ${accountsOf(t).map((a) => `${a.email} ${a.label}`).join(' ')} ${t.email} ${t.tags.join(' ')} ${t.notes} ${t.tenantId || ''}`.toLowerCase();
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
    { key: 'health', label: 'Health', fixed: true },
    { key: 'last', label: 'Last opened' },
    { key: 'status', label: 'Status' },
  ];

  function renderTenantsPage(el) {
    if (!$('.tenants', el)) {
      el.innerHTML = `
        <div class="tenants">
          <div class="tlist">
            <div id="start-box"></div>
            <div id="weekly"></div>
            <div class="tools">
              <div class="q">${icon('search')}<input type="search" id="tsearch" placeholder="Search name, domain, email, notes" autocomplete="off" spellcheck="false" /></div>
              <div class="row" id="tagchips"></div>
              <div class="right"><div class="viewsw" id="viewsw" role="group" aria-label="View"></div><select id="vsort" class="autow" aria-label="Sort by" hidden></select><button class="link-btn" id="lookup-all" hidden title="Finds the tenant ID of every tenant that has a domain or admin email but no tenant ID yet"></button><button class="link-btn" id="go-bin"></button><button class="btn primary" id="add-tenant">${icon('plus')}Add tenant</button><button class="icon-btn" id="detail-toggle" aria-pressed="false">${icon('panel')}</button></div>
            </div>
            <div class="table-wrap" id="twrap"></div>
          </div>
          <aside class="detail" id="detail"></aside>
        </div>`;
      // Hide or show the details panel on the right; remembered.
      const setDetail = (hidden) => {
        $('.tenants', el).classList.toggle('nodetail', hidden);
        const b = $('#detail-toggle', el);
        b.title = hidden ? 'Show the details panel' : 'Hide the details panel';
        b.setAttribute('aria-label', b.title);
        b.setAttribute('aria-pressed', String(!hidden));
        try {
          localStorage.setItem('tenanthop.detailHidden', hidden ? '1' : '0');
        } catch {
          /* ignore */
        }
      };
      let hiddenNow = false;
      try {
        hiddenNow = localStorage.getItem('tenanthop.detailHidden') === '1';
      } catch {
        /* ignore */
      }
      setDetail(hiddenNow);
      $('#detail-toggle', el).onclick = () => setDetail(!$('.tenants', el).classList.contains('nodetail'));
      const s = $('#tsearch', el);
      s.value = state.query;
      s.addEventListener('input', () => {
        state.query = s.value;
        renderTable();
      });
      s.addEventListener('keydown', onTableKey);
      $('#add-tenant', el).onclick = () => editTenant(null);
      $('#go-bin', el).onclick = () => goPage('bin');
      $('#viewsw', el).addEventListener('click', (e) => {
        const b = e.target.closest('[data-view]');
        if (b) setView(b.dataset.view);
      });
      $('#vsort', el).onchange = (e) => {
        const [key, dir] = e.target.value.split(':');
        state.sort = { key, dir: Number(dir) };
        renderTable();
      };
      $('#lookup-all', el).onclick = () => lookupMany(missingTenantIds().map((t) => t.id));
      drawWeekly();
      drawStart();
      $('#twrap', el).addEventListener('click', onTableClick);
      $('#twrap', el).addEventListener('dblclick', (e) => {
        const tr = e.target.closest('.trow');
        if (tr && !e.target.closest('[data-fav]')) openTenant(tr.dataset.id);
      });
      $('#twrap', el).addEventListener('contextmenu', (e) => {
        const tr = e.target.closest('.trow');
        if (!tr) return;
        e.preventDefault();
        // Right-clicking one of several selected tenants keeps the selection (Delete removes them all).
        const many = state.picked.size > 1 && state.picked.has(tr.dataset.id);
        if (!many) selectTenant(tr.dataset.id);
        call('tenants:menu', { id: tr.dataset.id, x: e.clientX, y: e.clientY, count: many ? state.picked.size : 1 }).catch(showError);
      });
      // Shift+click picks a range; don't let it select the text of the rows too.
      $('#twrap', el).addEventListener('mousedown', (e) => {
        if (e.shiftKey && e.target.closest('.trow')) e.preventDefault();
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
    renderViewSwitch();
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
    const look = $('#lookup-all');
    if (look) {
      const n = missingTenantIds().length;
      look.hidden = !n;
      look.textContent = `Look up ${n} tenant ID${n === 1 ? '' : 's'}`;
    }
  }

  function statusSignature() {
    // Includes which accounts are open, for "Sign in" / "Switch to tab" in the details panel.
    return state.tenants.map((t) => `${t.id}:${tenantStatus(t).key}:${openTabsOf(t.id).map((x) => x.accountId).join(',')}`).join('|');
  }

  function renderViewSwitch() {
    const sw = $('#viewsw');
    if (!sw) return;
    const names = { list: 'List', cards: 'Cards', icons: 'Icons' };
    const icons = { list: 'list', cards: 'cards', icons: 'grid' };
    sw.innerHTML = VIEWS.map((v) => `<button class="${state.view === v ? 'on' : ''}" data-view="${v}" title="${names[v]} view" aria-pressed="${state.view === v}">${icon(icons[v])}</button>`).join('');
    // Cards and icons have no column headings to click, so sorting is a list.
    const sort = $('#vsort');
    sort.hidden = state.view === 'list';
    const opts = [
      ['name:1', 'Name A to Z'],
      ['name:-1', 'Name Z to A'],
      ['last:1', 'Last opened'],
      ['status:1', 'Open first'],
      ['domain:1', 'Domain'],
    ];
    const cur = `${state.sort.key}:${state.sort.dir}`;
    sort.innerHTML = (opts.some(([v]) => v === cur) ? opts : [[cur, 'As in the list'], ...opts]).map(([v, l]) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${l}</option>`).join('');
  }

  // A tenant as a card (cards view) or a small tile (icons view).
  function tenantCardHtml(t) {
    const st = tenantStatus(t);
    const n = accountsOf(t).length;
    const sel = isSelected(t.id) ? ' sel' : '';
    if (state.view === 'icons') {
      return `<div class="ticon trow${sel}" data-id="${esc(t.id)}" title="${esc(t.name)}${t.domain ? `\n${esc(t.domain)}` : ''}\n${esc(st.text)}">
          ${markEl(t.name, true)}<span class="tn">${esc(t.name)}</span>
          <span class="dot ${st.cls}" aria-label="${esc(st.text)}"></span>${t.favourite ? `<span class="fav-on">${icon('star')}</span>` : ''}</div>`;
    }
    const health = healthOf(t);
    return `<div class="tcard trow${sel}" data-id="${esc(t.id)}">
        <div class="tc-top">${markEl(t.name, true)}
          <div class="tc-name"><b>${esc(t.name)}</b><span>${esc(t.domain || '')}</span></div>
          <button class="icon-btn fav${t.favourite ? ' on' : ''}" data-fav title="${t.favourite ? 'Remove from favourites' : 'Add to favourites'}">${icon('star')}</button></div>
        <div class="tc-acc muted">${esc(t.email) || 'No account saved'}${n > 1 ? ` <span class="more">+${n - 1}</span>` : ''}</div>
        ${t.tags.length ? `<div class="tc-tags">${t.tags.map((g) => `<span class="tag">${esc(g)}</span>`).join('')}</div>` : ''}
        ${health.length ? `<div class="hbs">${badgesHtml(health, { limit: 3 })}</div>` : ''}
        <div class="tc-foot"><span class="muted">${t.lastUsedAt ? `Opened ${esc(fmtWhen(t.lastUsedAt))}` : 'Never opened'}</span><span class="${st.cls}">${esc(st.text)}</span></div>
      </div>`;
  }

  function renderTable() {
    const wrap = $('#twrap');
    if (!wrap) return;
    state.statusSig = statusSignature();
    const scroll = wrap.scrollTop;
    const list = filtered();
    if (!state.selectedId || !list.some((t) => t.id === state.selectedId)) state.selectedId = list.length ? list[0].id : null;
    // A selection of several only keeps the tenants still shown (search and tag filters).
    for (const id of [...state.picked]) if (!list.some((t) => t.id === id)) state.picked.delete(id);
    if (state.picked.size < 2) state.picked.clear();
    if (!state.tenants.length) {
      wrap.innerHTML = `<div class="empty">No tenants yet.<br /><button class="btn primary" data-add>${icon('plus')}Add your first tenant</button></div>`;
      $('[data-add]', wrap).onclick = () => editTenant(null);
    } else if (!list.length) {
      wrap.innerHTML = '<div class="empty">No tenants match your search.</div>';
    } else {
      // Favourites get a section of their own above the rest (only when there are both).
      const favs = list.filter((t) => t.favourite);
      const others = list.filter((t) => !t.favourite);
      const grouped = favs.length > 0 && others.length > 0;
      const groupTitle = (text, n) => `${esc(text)} <span class="n">${n}</span>`;
      if (state.view !== 'list') {
        const grid = (items) => `<div class="tgrid ${state.view}">${items.map(tenantCardHtml).join('')}</div>`;
        wrap.innerHTML = grouped
          ? `<h3 class="tgroup-h">${icon('star')}${groupTitle('Favourites', favs.length)}</h3>${grid(favs)}<h3 class="tgroup-h">${groupTitle('Other tenants', others.length)}</h3>${grid(others)}`
          : grid(list);
        paint(wrap);
        wrap.scrollTop = scroll;
        return renderDetail();
      }
      const head = COLUMNS.map((c) => {
        const sorted = state.sort.key === c.key;
        return `<th class="${c.fixed ? '' : 'sortable'}${sorted ? ' sorted' : ''}" ${c.fixed ? '' : `data-sort="${c.key}"`}>${c.label}${sorted ? (state.sort.dir > 0 ? ' ▴' : ' ▾') : ''}</th>`;
      }).join('');
      const groupRow = (html) => `<tr class="tgroup"><td colspan="${COLUMNS.length + 1}">${html}</td></tr>`;
      const rows = list
        .map((t, i) => {
          const heading = !grouped ? '' : i === 0 ? groupRow(`${icon('star')}${groupTitle('Favourites', favs.length)}`) : i === favs.length ? groupRow(groupTitle('Other tenants', others.length)) : '';
          const st = tenantStatus(t);
          return `${heading}<tr class="trow${isSelected(t.id) ? ' sel' : ''}" data-id="${esc(t.id)}">
            <td class="fav"><button class="icon-btn${t.favourite ? ' on' : ''}" data-fav title="${t.favourite ? 'Remove from favourites' : 'Add to favourites'}">${icon('star')}</button></td>
            <td><span class="nm">${markEl(t.name)}${esc(t.name)}</span></td>
            <td class="muted">${esc(t.domain)}${t.otherDomains && t.otherDomains.length ? ` <span class="more" title="${esc(t.otherDomains.join(', '))}">+${t.otherDomains.length}</span>` : ''}</td>
            <td class="muted">${esc(t.email)}${accountsOf(t).length > 1 ? ` <span class="more" title="${esc(accountsOf(t).slice(1).map((a) => `${accountName(a)}${a.label && a.email ? ` (${a.email})` : ''}`).join('\n'))}">+${accountsOf(t).length - 1}</span>` : ''}</td>
            <td>${t.tags.map((g) => `<span class="tag">${esc(g)}</span>`).join('')}</td>
            <td class="health">${badgesHtml(healthOf(t), { limit: 2 })}</td>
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
    const id = tr.dataset.id;
    if (e.ctrlKey || e.metaKey) {
      // Ctrl+click: add or remove one tenant.
      if (!state.picked.size && state.selectedId) state.picked.add(state.selectedId);
      if (state.picked.has(id)) state.picked.delete(id);
      else state.picked.add(id);
      if (state.picked.has(id)) state.selectedId = id;
      else if (state.picked.size) state.selectedId = [...state.picked].pop();
      if (state.picked.size < 2) state.picked.clear();
      return paintSelection();
    }
    if (e.shiftKey && state.selectedId) {
      // Shift+click: everything between the last tenant clicked and this one.
      const list = filtered();
      const a = list.findIndex((t) => t.id === state.selectedId);
      const b = list.findIndex((t) => t.id === id);
      if (a >= 0 && b >= 0) {
        state.picked = new Set(list.slice(Math.min(a, b), Math.max(a, b) + 1).map((t) => t.id));
        if (state.picked.size < 2) state.picked.clear();
        return paintSelection();
      }
    }
    selectTenant(id);
  }

  function isSelected(id) {
    return state.picked.size ? state.picked.has(id) : id === state.selectedId;
  }

  function paintSelection() {
    $$('.trow').forEach((r) => r.classList.toggle('sel', isSelected(r.dataset.id)));
    renderDetail();
  }

  function selectTenant(id) {
    state.selectedId = id;
    state.picked.clear();
    paintSelection();
  }

  function onTableKey(e) {
    const list = filtered();
    const i = list.findIndex((t) => t.id === state.selectedId);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      // In cards and icons, down/up move a whole row of the grid.
      let step = 1;
      if (state.view !== 'list') {
        const tiles = $$('#twrap .tgrid:last-of-type .trow');
        const top = tiles.length ? tiles[0].offsetTop : 0;
        step = Math.max(1, tiles.filter((x) => x.offsetTop === top).length);
      }
      const next = list[Math.max(0, Math.min(list.length - 1, i + (e.key === 'ArrowDown' ? step : -step)))];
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
    if (state.picked.size > 1) return renderPicked(box);
    const t = tenantById(state.selectedId);
    if (!t) {
      box.innerHTML = '<p class="muted">Select a tenant to see its details.</p>';
      return;
    }
    const open = !!tabForTenant(t.id);
    const st = tenantStatus(t);
    const accounts = accountsOf(t);
    const many = accounts.length > 1;
    const health = healthOf(t);
    const latest = latestReportFor(t.id);
    box.innerHTML = `
      <div class="dh">${markEl(t.name, true)}<div><button class="link-btn dh-name" data-page title="Everything about ${esc(t.name)} on one page">${esc(t.name)}</button><span>${esc(t.domain || t.email || '')}</span></div></div>
      <div class="drow2"><button class="btn primary" data-open>${open ? 'Switch to tab' : many ? 'Sign in…' : 'Sign in'}</button><button class="btn" data-page-btn>Tenant page</button></div>
      ${health.length ? `<div class="hbs">${badgesHtml(health, { reportId: latest ? latest.id : '' })}</div>` : ''}
      <div class="dsec">${many ? `Accounts <span class="muted small">(the first is the main one, used for reports)</span>` : 'Admin account'}</div>
      ${accounts.length ? `<ul class="accts">${accounts.map((a) => accountRowHtml(t, a, many)).join('')}</ul>` : '<p class="muted">No account saved. Use Edit to add one.</p>'}
      <dl>
        ${t.otherDomains && t.otherDomains.length ? `<dt>Other domains</dt><dd>${t.otherDomains.map(esc).join('<br />')}</dd>` : ''}
        <dt>Tenant ID</dt><dd>${t.tenantId ? esc(t.tenantId) : t.domain || t.email ? '<button class="link-btn" data-lookup>Look up</button>' : '<span class="muted">Add a domain to look it up</span>'}</dd>
        <dt>Status</dt><dd class="${st.cls}">${st.text}</dd>
        <dt>Start page</dt><dd>${t.startUrl ? esc(t.startUrl) : 'Microsoft 365 admin centre'}</dd>
      </dl>
      <div class="dsec">Open in</div>
      <div class="centres">${state.portals
        .filter((p) => p.key !== 'm365')
        .map((p) => `<button data-portal="${esc(p.key)}" title="${esc(p.label)}">${esc(p.short)}</button>`)
        .join('')}</div>
      <button class="btn small ps-open" data-ps title="Jobs for settings that can only be changed with PowerShell, or a PowerShell window signed in to this tenant for typing commands yourself">${icon('terminal')}PowerShell…</button>
      <div class="dsec">Report</div>
      <div id="detail-report">${detailReportHtml(t)}</div>
      ${t.notes ? `<div class="dsec">Notes</div><div class="dnotes">${esc(t.notes)}</div>` : ''}
      <div class="dfoot"><button class="btn small" data-edit>Edit</button><button class="btn small danger" data-delete title="Moves it to the recycle bin, where you can restore it for 30 days. To delete several, Ctrl+click or Shift+click them in the list">Delete</button></div>`;
    paint(box);
    $('[data-open]', box).onclick = () => openTenant(t.id);
    $('[data-page]', box).onclick = () => openTenantPage(t.id);
    $('[data-page-btn]', box).onclick = () => openTenantPage(t.id);
    $('[data-ps]', box).onclick = () => powerShellMenu(t.id);
    $$('[data-copy]', box).forEach((b) => (b.onclick = () => copyField(t.id, b.dataset.copy, b.dataset.acc)));
    $$('[data-acc-open]', box).forEach((b) => (b.onclick = () => openTenant(t.id, b.dataset.accOpen)));
    $$('[data-portal]', box).forEach((b) => (b.onclick = () => openTenantAt(t.id, b.dataset.portal)));
    $('[data-edit]', box).onclick = () => editTenant(t.id);
    $('[data-delete]', box).onclick = () => deleteTenant(t.id);
    const lk = $('[data-lookup]', box);
    if (lk) lk.onclick = () => lookupAndSave(t);
    paintMeters(box);
    wireReportButtons(box);
  }

  // The details panel while several tenants are selected.
  function renderPicked(box) {
    const list = state.tenants.filter((t) => state.picked.has(t.id));
    const shown = list.slice(0, 12);
    box.innerHTML = `
      <div class="dh"><div><b>${list.length} tenants selected</b><span>Ctrl+click to add or remove one, Shift+click for a range</span></div></div>
      <ul class="picked">${shown.map((t) => `<li>${markEl(t.name)}${esc(t.name)}</li>`).join('')}</ul>
      ${list.length > shown.length ? `<p class="muted">and ${list.length - shown.length} more</p>` : ''}
      <div class="dfoot"><button class="btn small" data-clear>Clear selection</button><button class="btn small" data-tags-many>Tags…</button><button class="btn small" data-lookup-many>Look up tenant IDs</button><button class="btn small danger" data-delete-many>Delete ${list.length} tenants</button></div>`;
    paint(box);
    $('[data-clear]', box).onclick = () => {
      state.picked.clear();
      paintSelection();
    };
    $('[data-delete-many]', box).onclick = () => deleteTenants(list.map((t) => t.id));
    $('[data-lookup-many]', box).onclick = () => lookupMany(list.map((t) => t.id));
    $('[data-tags-many]', box).onclick = () => tagMany(list.map((t) => t.id));
  }

  // One account in the details panel: who, how it signs in, password age, and its buttons.
  function accountRowHtml(t, a, many) {
    const age = passwordAge(a);
    const tab = many ? tabForTenant(t.id, a.id) : null;
    const how =
      a.method === 'passkey'
        ? 'Passkey or security key'
        : a.hasPassword
          ? `Password saved ${age ? (age.days === 0 ? 'today' : `${age.text} ago`) : ''}`
          : 'No password saved';
    return `<li class="acct">
        <div class="who">${many ? `<b>${esc(accountName(a))}</b>` : ''}<span class="one" title="${esc(a.email)}">${esc(a.email) || '<span class="muted">No email</span>'}</span>
          <span class="how${passwordIsOld(a) ? ' warn-text' : ''}">${esc(how)}${passwordIsOld(a) ? '. Time to change it' : ''}</span></div>
        <div class="drow">
          ${many ? `<button class="btn small" data-acc-open="${esc(a.id)}">${tab ? 'Switch to tab' : 'Sign in'}</button>` : ''}
          <button class="btn small" data-copy="email" data-acc="${esc(a.id)}" ${a.email ? '' : 'disabled'}>${icon('mail')}Copy email</button>
          <button class="btn small" data-copy="password" data-acc="${esc(a.id)}" ${a.hasPassword ? '' : 'disabled'}>${icon('key')}Copy password</button>
        </div>
      </li>`;
  }

  // Adds tags to, or removes tags from, several tenants at once.
  async function tagMany(ids) {
    const list = ids.map(tenantById).filter(Boolean);
    if (!list.length) return;
    // Tags on any of them, with how many have each.
    const counts = new Map();
    for (const t of list) for (const g of t.tags) counts.set(g, (counts.get(g) || 0) + 1);
    const onThem = [...counts.keys()].sort((a, b) => a.localeCompare(b));
    const known = [...new Set(state.tenants.flatMap((t) => t.tags))].sort((a, b) => a.localeCompare(b));
    const change = await modal(
      `<form autocomplete="off" novalidate><h2>Tags for ${list.length} tenants</h2>
        <label>Add tags <span class="muted small">(separate with commas)</span>
          <input name="add" maxlength="300" list="tag-suggest" placeholder="Retail, Priority" /></label>
        <datalist id="tag-suggest">${known.map((g) => `<option value="${esc(g)}"></option>`).join('')}</datalist>
        ${
          onThem.length
            ? `<p class="muted">Remove tags from them:</p>
               <div class="tag-remove">${onThem
                 .map(
                   (g) => `<label class="check"><input type="checkbox" name="rm" value="${esc(g)}" />
                     <span><span class="tag">${esc(g)}</span> <span class="muted small">on ${counts.get(g)} of ${list.length}</span></span></label>`
                 )
                 .join('')}</div>`
            : '<p class="muted">None of them has a tag yet.</p>'
        }
        <p class="error" data-err></p>
        <div class="modal-actions"><button type="button" class="btn" data-cancel>Cancel</button><button class="btn primary">Save</button></div></form>`,
      (root, close) => {
        const form = $('form', root);
        form.onsubmit = (e) => {
          e.preventDefault();
          // A tag typed in another case uses the spelling already in use ("retail" -> "Retail").
          const add = form.elements.add.value
            .split(/[;,|]/)
            .map((x) => x.trim())
            .filter(Boolean)
            .map((x) => known.find((g) => g.toLowerCase() === x.toLowerCase()) || x);
          const rm = $$('[name=rm]:checked', root).map((b) => b.value);
          if (!add.length && !rm.length) return ($('[data-err]', root).textContent = 'Type a tag to add, or tick one to remove.');
          close({ add, rm });
        };
      }
    );
    if (!change) return;
    const lower = (g) => g.toLowerCase();
    const rmSet = new Set(change.rm.map(lower));
    let changed = 0;
    const before = []; // for Undo
    try {
      for (const t of list) {
        const kept = t.tags.filter((g) => !rmSet.has(lower(g)));
        const have = new Set(kept.map(lower));
        const tags = [...kept, ...change.add.filter((g) => !have.has(lower(g)) && have.add(lower(g)))];
        if (tags.length === t.tags.length && tags.every((g, i) => g === t.tags[i])) continue;
        before.push({ id: t.id, tags: [...t.tags] });
        await call('tenants:update', { id: t.id, data: { tags } });
        changed++;
      }
    } catch (ex) {
      showError(ex);
    }
    await loadTenants();
    renderAll();
    if (!changed) return toast('No tags changed.');
    toast(`Updated the tags of ${changed} tenant${changed === 1 ? '' : 's'}.`, {
      ms: 10000,
      action: {
        label: 'Undo',
        run: async () => {
          for (const b of before) await call('tenants:update', { id: b.id, data: { tags: b.tags } }).catch(showError);
          await loadTenants();
          renderAll();
          toast('Tags put back.');
        },
      },
    });
  }

  // An admin email's domain used by several saved tenants (an MSP's own account used for
  // many clients, say) belongs to none of them in particular, so it can't find a tenant.
  // .onmicrosoft.com addresses are always one tenant's own.
  function sharedEmailDomain(t, email = t.email) {
    const dom = String(email || '').split('@')[1];
    if (!dom || /\.onmicrosoft\.com$/i.test(dom)) return '';
    const d = dom.toLowerCase();
    const users = state.tenants.filter((x) => x.id !== t.id && accountsOf(x).some((a) => String(a.email || '').toLowerCase().endsWith(`@${d}`)));
    return users.length ? d : '';
  }

  // What to look a tenant up by: its domain, else its admin email (unless that's shared).
  function lookupKey(t) {
    if (t.domain) return { q: t.domain };
    const shared = sharedEmailDomain(t);
    if (shared) return { q: '', why: `its admin email is @${shared}, which other tenants use too, so it isn't this tenant's own domain. Add the tenant's domain in Edit.` };
    return { q: t.email };
  }

  // ------------------------------------------------------------ PowerShell menu

  // The last job, services and Graph permissions you used are remembered on this computer.
  function psPrefs(next) {
    try {
      if (next) localStorage.setItem('tenanthop.ps', JSON.stringify(next));
      return JSON.parse(localStorage.getItem('tenanthop.ps') || '{}') || {};
    } catch {
      return next || {};
    }
  }

  // Jobs by the situation they're for, as requests usually arrive. A job can be in several.
  const PS_SITUATIONS = [
    ['Someone is starting', ['user-starter', 'user-pwreset', 'mbx-perms', 'cal-grant']],
    ['Someone is leaving', ['user-leaver', 'mbx-hold', 'mbx-perms', 'mbx-noautomap', 'cal-remove', 'dl-members']],
    ['An account was hacked', ['user-hacked', 'mbx-rules', 'user-pwreset', 'mail-trace']],
    ["Email didn't arrive or went wrong", ['mail-trace', 'mbx-rules', 'org-settings', 'org-directsend', 'mbx-smtpauth']],
    ['Calendars and meeting rooms', ['cal-show', 'cal-grant', 'cal-remove', 'org-calsharing', 'room-subject', 'room-external']],
    ['Mailbox access and storage', ['mbx-perms', 'mbx-noautomap', 'mbx-sentitems', 'mbx-archive', 'mbx-hold']],
    ['Tighten security', ['org-secdefaults', 'org-calegacy', 'org-smtpauth', 'org-appconsent', 'org-guestinvites', 'org-audit', 'org-mbxaudit', 'org-spsharing']],
    ['Tidy up accounts', ['user-stale', 'user-staleguests', 'user-pwexpiry-list', 'user-pwexpiry']],
    ['Organisation settings', ['org-settings', 'org-customise', 'org-focused', 'org-directsend']],
  ];

  // Signing in with an account from another organisation (an MSP's own): Exchange needs
  // to be told which customer. Ticked when the account's domain isn't one of the tenant's.
  function looksLikePartner(t, a) {
    const dom = String((a && a.email) || '').split('@')[1] || '';
    const mine = domainsOf(t).map((d) => d.toLowerCase());
    return !!dom && mine.length > 0 && !mine.includes(dom.toLowerCase()) && !/\.onmicrosoft\.com$/i.test(dom);
  }

  let psMenuCache = null;
  // preset: { task, values, others? } opens on that job with those values filled in, and other
  // tenants ticked to run it for too (from the Overview's fix buttons).
  async function powerShellMenu(id, preset = null) {
    const t = tenantById(id);
    if (!t) return;
    const accounts = accountsOf(t).filter((a) => a.email);
    if (!accounts.length) return toast(`Add an admin account to ${t.name} first, with Edit.`, { kind: 'error' });
    let m;
    try {
      m = psMenuCache || (psMenuCache = await call('ps:menu'));
    } catch (ex) {
      return showError(ex);
    }
    const prefs = psPrefs();
    const open = tabForTenant(t.id);
    const startAcc = (open && accounts.find((a) => a.id === open.accountId)) || accounts[0];
    const groups = [...new Set(m.tasks.map((x) => x.group))];
    const first =
      preset && m.tasks.some((x) => x.id === preset.task)
        ? preset.task
        : prefs.task && (prefs.task === 'manual' || m.tasks.some((x) => x.id === prefs.task))
          ? prefs.task
          : m.tasks[0].id;

    // Other tenants a job runs for too (jobs that need no names typed in).
    const others = new Set(((preset && preset.others) || []).filter((x) => x !== t.id && tenantById(x)));
    // The ones ticked already (from the Overview) first, then by name.
    const otherChoices = state.tenants
      .filter((x) => x.id !== t.id && accountsOf(x).some((a) => a.email))
      .sort((a, b) => (others.has(b.id) ? 1 : 0) - (others.has(a.id) ? 1 : 0) || a.name.localeCompare(b.name));
    const manyHtml = () => {
      const tags = [...new Set(otherChoices.flatMap((x) => x.tags))].sort((a, b) => a.localeCompare(b));
      return `<details class="ps-many" ${others.size ? 'open' : ''}><summary>Also run it for other tenants <span class="muted" data-many-count>${others.size ? `(${others.size} ticked)` : ''}</span></summary>
        <p class="hint">One PowerShell window works through them in turn: for each tenant it signs in with the main admin account, runs the job (asking before any change) and signs out. You can skip any tenant.</p>
        ${tags.length ? `<div class="row chips">${tags.map((g) => `<button type="button" class="chip" data-many-tag="${esc(g)}">${esc(g)}</button>`).join('')}<button type="button" class="chip" data-many-none>None</button></div>` : ''}
        <div class="picklist ps-picks">${otherChoices.map((x) => `<label class="check"><input type="checkbox" name="other" value="${esc(x.id)}" ${others.has(x.id) ? 'checked' : ''} /><span class="nm">${markEl(x.name)}${esc(x.name)}</span></label>`).join('')}</div></details>`;
    };

    const formHtml = (taskId) => {
      if (taskId === 'manual') {
        const chosen = prefs.services && prefs.services.length ? prefs.services : ['exchange'];
        return `<h3>Type commands yourself</h3>
          <p class="muted">Opens PowerShell connected to the services you tick, then leaves it to you.</p>
          <div class="ps-svcs">${m.services
            .map((x) => `<label class="check"><input type="checkbox" name="svc" value="${esc(x.key)}" ${chosen.includes(x.key) ? 'checked' : ''} /><span>${esc(x.name)}</span></label>`)
            .join('')}</div>
          <label>Microsoft Graph permissions <span class="muted small">(separate with commas)</span>
            <input name="scopes" value="${esc((prefs.scopes && prefs.scopes.length ? prefs.scopes : m.defaultScopes).join(', '))}" spellcheck="false" /></label>
          <p class="hint">Read permissions are enough to look. To change things, add the matching write permission, e.g. User.ReadWrite.All. Microsoft asks you to approve new permissions the first time.</p>`;
      }
      const task = m.tasks.find((x) => x.id === taskId);
      const opt = (i) => (i.optional ? ' <span class="muted small">(optional)</span>' : '');
      const helpOf = (i) => (i.help ? `<span class="muted small">${esc(i.help)}</span>` : '');
      const prefill = (i) => (i.prefill === 'domain' ? t.domain || '' : '');
      const field = (i) => {
        if (i.kind === 'choice') return `<label>${esc(i.label)}<select name="${esc(i.name)}">${i.options.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('')}</select></label>`;
        if (i.kind === 'check') return `<label class="check"><input type="checkbox" name="${esc(i.name)}" ${i.default ? 'checked' : ''} /><span>${esc(i.label)}</span></label>`;
        if (i.kind === 'textarea') return `<label>${esc(i.label)}${opt(i)}<textarea name="${esc(i.name)}" rows="3" maxlength="2000" placeholder="${esc(i.placeholder || '')}"></textarea>${helpOf(i)}</label>`;
        return `<label>${esc(i.label)}${opt(i)}<input name="${esc(i.name)}" value="${esc(prefill(i))}" placeholder="${esc(i.placeholder || '')}" spellcheck="false" autocomplete="off" />${helpOf(i)}</label>`;
      };
      const checks = task.inputs.filter((i) => i.kind === 'check');
      return `<h3>${esc(task.title)}</h3>
        <p>${esc(task.help)}</p>
        ${task.inputs.filter((i) => i.kind !== 'check').map(field).join('')}
        ${checks.length ? `<div class="ps-checks">${checks.map(field).join('')}</div>` : ''}
        <p class="ps-note">${
          task.steps
            ? `${icon('alert')}Each change is shown and asked about on its own in PowerShell, so you can skip any.`
            : task.change
              ? `${icon('alert')}Changes a setting. PowerShell shows the commands and asks before running them.`
              : 'Only looks: nothing is changed.'
        } Connects to ${esc(task.connects)}.</p>
        ${task.many && otherChoices.length ? manyHtml() : ''}`;
    };

    await modal(
      `<form autocomplete="off" novalidate><h2>PowerShell for ${esc(t.name)}</h2>
        <div class="ps-wrap">
          <div class="ps-side">
            <div class="ps-find"><input type="search" data-ps-search placeholder="Find a job" aria-label="Find a job" /></div>
            <div class="seg small ps-by"><button type="button" data-ps-by="situation">By situation</button><button type="button" data-ps-by="type">By type</button></div>
            <nav class="ps-list" aria-label="Jobs" data-ps-nav></nav>
          </div>
          <div class="ps-form" data-form></div>
        </div>
        <div class="ps-common">
          ${
            accounts.length > 1
              ? `<label>Sign in as<select name="account">${accounts.map((a) => `<option value="${esc(a.id)}" ${a.id === startAcc.id ? 'selected' : ''}>${esc(accountName(a))}${a.label && a.email ? ` (${esc(a.email)})` : ''}</option>`).join('')}</select></label>`
              : `<p class="muted">Signs in as ${esc(accounts[0].email)}</p>`
          }
          <label class="check" data-partner-row><input type="checkbox" name="partner" /><span>This is a partner (MSP) account from another organisation</span></label>
          <label class="check" data-copy-row><input type="checkbox" name="copypw" checked /><span>Copy the password, to paste when Microsoft asks (cleared after 30 seconds)</span></label>
        </div>
        ${m.available ? '' : `<p class="error">${esc(friendly(new Error('PS_NOT_FOUND')))} Copy script still works.</p>`}
        <p class="error" data-err></p>
        <div class="modal-actions"><button type="button" class="btn" data-cancel>Close</button>
          <button type="button" class="btn" data-copy title="Copy the script, to paste into a PowerShell window yourself">Copy script</button>
          <button class="btn primary" ${m.available ? '' : 'disabled'}>Open PowerShell</button></div></form>`,
      (root, close) => {
        const form = $('form', root);
        const err = $('[data-err]', root);
        let current = first;
        // The job list: recently used first, then by situation or by type, filtered by the search.
        let by = prefs.by === 'type' ? 'type' : 'situation';
        const known = new Map(m.tasks.map((x) => [x.id, x]));
        const item = (x) => `<button type="button" class="ps-item${x.id === current ? ' on' : ''}" data-task="${esc(x.id)}">${esc(x.title)}</button>`;
        const drawNav = () => {
          const q = $('[data-ps-search]', root).value.trim().toLowerCase();
          const words = q.split(/\s+/).filter(Boolean);
          const hit = (x, extra = '') => !words.length || words.every((w) => `${x.title} ${x.help} ${x.group} ${extra}`.toLowerCase().includes(w));
          $$('[data-ps-by]', root).forEach((b) => b.classList.toggle('on', b.dataset.psBy === by));
          let html = '';
          if (!words.length || 'type commands yourself manual'.includes(q)) html += `<button type="button" class="ps-item${current === 'manual' ? ' on' : ''}" data-task="manual">${icon('terminal')}Type commands yourself</button>`;
          const recent = (psPrefs().recent || []).map((rid) => known.get(rid)).filter(Boolean).slice(0, 4);
          if (!words.length && recent.length) html += `<div class="ps-group">Recently used</div>${recent.map(item).join('')}`;
          const sections =
            by === 'situation'
              ? [...PS_SITUATIONS.map(([g, ids]) => [g, ids.map((i) => known.get(i)).filter(Boolean)]), ['Everything else', m.tasks.filter((x) => !PS_SITUATIONS.some(([, ids]) => ids.includes(x.id)))]]
              : groups.map((g) => [g, m.tasks.filter((x) => x.group === g)]);
          let shown = 0;
          const seen = new Set();
          for (const [g, list] of sections) {
            // While searching, each job shows once.
            const found = list.filter((x) => hit(x, g) && !(words.length && seen.has(x.id)));
            if (!found.length) continue;
            found.forEach((x) => seen.add(x.id));
            shown += found.length;
            html += `<div class="ps-group">${esc(g)}</div>${found.map(item).join('')}`;
          }
          if (words.length && !shown) html += '<p class="muted small ps-none">No job matches. Try other words, or type commands yourself.</p>';
          const nav = $('[data-ps-nav]', root);
          nav.innerHTML = html;
          paint(nav);
          $$('.ps-item', nav).forEach((b) => (b.onclick = () => pick(b.dataset.task)));
        };
        $('[data-ps-search]', root).oninput = drawNav;
        $('[data-ps-search]', root).onkeydown = (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            const firstHit = $('[data-ps-nav] .ps-item', root);
            if (firstHit) pick(firstHit.dataset.task);
          }
        };
        $$('[data-ps-by]', root).forEach(
          (b) =>
            (b.onclick = () => {
              by = b.dataset.psBy;
              psPrefs({ ...psPrefs(), by });
              drawNav();
            })
        );
        const acc = () => accounts.find((a) => a.id === (form.elements.account ? form.elements.account.value : accounts[0].id)) || accounts[0];
        const syncAccount = () => {
          const a = acc();
          form.elements.partner.checked = looksLikePartner(t, a);
          $('[data-copy-row]', root).hidden = !a.hasPassword || a.method === 'passkey';
        };
        const pick = (taskId) => {
          current = taskId;
          $$('.ps-item', root).forEach((b) => b.classList.toggle('on', b.dataset.task === taskId));
          const onItem = $('.ps-item.on', root);
          if (onItem) onItem.scrollIntoView({ block: 'nearest' });
          $('[data-form]', root).innerHTML = formHtml(taskId);
          paint($('[data-form]', root));
          const countMany = () => {
            const c = $('[data-many-count]', root);
            if (c) c.textContent = others.size ? `(${others.size} ticked)` : '';
            const many = others.size > 0 && (m.tasks.find((x) => x.id === current) || {}).many;
            $('[data-copy-row]', root).classList.toggle('dim', !!many);
            $('form button.primary', root).textContent = many ? `Open PowerShell for ${others.size + 1} tenants` : 'Open PowerShell';
          };
          $$('[name=other]', root).forEach((b) => (b.onchange = () => (b.checked ? others.add(b.value) : others.delete(b.value), countMany())));
          $$('[data-many-tag]', root).forEach(
            (c) =>
              (c.onclick = () => {
                const tag = c.dataset.manyTag.toLowerCase();
                for (const b of $$('[name=other]', root)) if (tenantById(b.value).tags.some((x) => x.toLowerCase() === tag)) (b.checked = true), others.add(b.value);
                countMany();
              })
          );
          const none = $('[data-many-none]', root);
          if (none) none.onclick = () => ($$('[name=other]', root).forEach((b) => (b.checked = false)), others.clear(), countMany());
          countMany();
          if (preset && preset.task === taskId && preset.values) {
            for (const [k, v] of Object.entries(preset.values)) {
              const el = $(`[data-form] [name="${CSS.escape(k)}"]`, root);
              if (!el) continue;
              if (el.type === 'checkbox') el.checked = v === 'yes' || v === true;
              else el.value = String(v);
            }
          }
          err.textContent = '';
          const firstInput = $('[data-form] input:not([type=checkbox]), [data-form] select', root);
          if (firstInput) firstInput.focus();
        };
        const gather = () => {
          const out = { tenantId: t.id, accountId: acc().id, partner: form.elements.partner.checked, copyPassword: !$('[data-copy-row]', root).hidden && form.elements.copypw.checked };
          if (current === 'manual') {
            out.services = $$('[name=svc]:checked', root).map((b) => b.value);
            out.graphScopes = String(form.elements.scopes.value || '').split(/[\s,;]+/).filter(Boolean);
          } else {
            out.taskId = current;
            out.values = {};
            for (const el of $$('[data-form] input, [data-form] select, [data-form] textarea', root)) if (el.name !== 'other') out.values[el.name] = el.type === 'checkbox' ? (el.checked ? 'yes' : 'no') : el.value;
            const task = m.tasks.find((x) => x.id === current);
            if (task && task.many && others.size) {
              out.others = [...others].map((oid) => {
                const ot = tenantById(oid);
                const oa = accountsOf(ot).find((a) => a.email);
                return { tenantId: oid, accountId: oa.id, partner: looksLikePartner(ot, oa) };
              });
              out.copyPassword = false;
            }
          }
          return out;
        };
        const remember = (o) => {
          const p = psPrefs();
          const recent = current === 'manual' ? p.recent || [] : [current, ...(p.recent || []).filter((x) => x !== current)].slice(0, 6);
          psPrefs({ ...p, task: current, recent, ...(o.services ? { services: o.services, scopes: o.graphScopes } : {}) });
        };
        drawNav();
        if (form.elements.account) form.elements.account.onchange = syncAccount;
        $('[data-copy]', root).onclick = async () => {
          try {
            const o = gather();
            await call('ps:copyScript', o);
            remember(o);
            err.textContent = '';
            toast('Script copied. Paste it into PowerShell (it contains no password).');
          } catch (ex) {
            err.textContent = friendly(ex);
          }
        };
        form.onsubmit = async (e) => {
          e.preventDefault();
          try {
            const o = gather();
            err.textContent = '';
            const go = $('form button.primary', root);
            const label = go.textContent;
            go.disabled = true;
            go.textContent = 'Signing in…';
            let r;
            try {
              r = await call('ps:open', o);
            } finally {
              go.disabled = false;
              go.textContent = label;
            }
            remember(o);
            close(true);
            const n = o.others ? o.others.length + 1 : 1;
            toast(
              r.signedIn
                ? `PowerShell is opening, signed in by TenantHop${n > 1 ? ` (${r.signedIn} of ${n} tenants; it asks before each one)` : ` as ${acc().email}`}. No sign-in needed in PowerShell for Exchange or Graph.`
                : o.others
                  ? `PowerShell is opening for ${n} tenants. It asks before each one, and shows which account to sign in with.`
                  : `PowerShell is opening. Sign in as ${acc().email} when Microsoft asks.${r.copied ? ' The password is copied for 30 seconds.' : ''}`,
              { ms: 10000 }
            );
          } catch (ex) {
            err.textContent = friendly(ex);
          }
        };
        syncAccount();
        pick(first);
      },
      { cls: 'ps' }
    );
  }

  // Tenants that could be looked up (they have a domain or admin email) but have no tenant ID.
  function missingTenantIds() {
    return state.tenants.filter((t) => !t.tenantId && (t.domain || t.email));
  }

  // Looks up the tenant ID of several tenants (4 at a time) and saves what's found. A tenant
  // without a domain also gets the domain it was found by (from its admin email).
  async function lookupMany(ids) {
    const all = ids.map(tenantById).filter((t) => t && (t.domain || t.email));
    if (!all.length) return toast('Add a domain or admin email to a tenant to look it up.');
    const found = [];
    const missing = [];
    const failed = [];
    // Tenants whose only clue is a shared admin email domain are left out, with the reason.
    const list = all.filter((t) => {
      const k = lookupKey(t);
      if (!k.q) failed.push({ t, why: k.why });
      return !!k.q;
    });
    let done = 0;
    let stop = false;
    const result = modal(
      `<h2>Looking up tenant IDs</h2>
       <p data-prog>0 of ${list.length}</p>
       <div class="modal-actions"><button class="btn" data-cancel>Stop</button></div>`,
      () => {}
    );
    // Closing the box (Stop or Esc) stops after the lookups already running.
    result.then(() => (stop = true));
    const queue = [...list];
    const worker = async () => {
      while (queue.length && !stop) {
        const t = queue.shift();
        try {
          const r = await call('tenants:lookup', lookupKey(t).q);
          if (r.found) {
            await call('tenants:update', { id: t.id, data: { tenantId: r.tenantId, ...(t.domain ? {} : { domain: r.domain }) } });
            found.push(t);
          } else missing.push({ t, domain: r.domain });
        } catch (ex) {
          failed.push({ t, why: friendly(ex) });
        }
        done++;
        const prog = $('#modal-root [data-prog]');
        if (prog) prog.textContent = `${done} of ${list.length}: ${found.length} found`;
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    const stopped = stop;
    // Close the progress box if it's still open, then show what happened.
    for (const close of [...modalClosers]) close(null);
    await loadTenants();
    renderAll();
    if (!missing.length && !failed.length) {
      return toast(`Saved ${found.length} tenant ID${found.length === 1 ? '' : 's'}${stopped && done < list.length ? `. Stopped with ${list.length - done} left` : ''}.`, { ms: 9000 });
    }
    await modal(
      `<h2>Tenant ID lookup</h2>
       <p>Saved ${found.length} tenant ID${found.length === 1 ? '' : 's'}.${stopped && done < list.length ? ` Stopped with ${list.length - done} not looked up.` : ''}</p>
       ${missing.length ? `<p><b>No Microsoft 365 tenant uses these domains</b>. Check the domain in Edit:</p><ul class="confirm-list">${missing.map((m) => `<li>${esc(m.t.name)}: ${esc(m.domain)}</li>`).join('')}</ul>` : ''}
       ${failed.length ? `<p><b>Couldn't look up</b>:</p><ul class="confirm-list">${failed.map((f) => `<li>${esc(f.t.name)}: ${esc(f.why)}</li>`).join('')}</ul>` : ''}
       <div class="modal-actions"><button class="btn primary" data-cancel>OK</button></div>`,
      () => {}
    );
  }

  async function lookupAndSave(t) {
    try {
      const k = lookupKey(t);
      if (!k.q) return toast(`Can't look up ${t.name}: ${k.why}`, { kind: 'error', ms: 12000 });
      const r = await call('tenants:lookup', k.q);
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

  // Which account to use. One account, or a tab of the tenant already open: no question.
  // Otherwise (several accounts) you choose. Resolves to an account id, '' for "no preference",
  // or null when you cancel.
  async function chooseAccount(t, { verb = 'Sign in to' } = {}) {
    const list = accountsOf(t);
    if (list.length < 2) return '';
    const open = tabForTenant(t.id);
    if (open) return open.accountId || '';
    return modal(
      `<h2>${esc(verb)} ${esc(t.name)} as</h2>
       <div class="acct-pick">${list
         .map(
           (a, i) => `<button class="pick" data-pick="${esc(a.id)}"><span class="n">${i + 1}</span>
             <span class="who"><b>${esc(accountName(a))}</b>${a.label && a.email ? `<span>${esc(a.email)}</span>` : ''}</span>
             <span class="muted small">${a.method === 'passkey' ? 'Passkey' : a.hasPassword ? 'Password' : 'No password saved'}${i === 0 ? ', main' : ''}</span></button>`
         )
         .join('')}</div>
       <p class="hint">Each account signs in in its own private tab. Press 1 to ${list.length > 9 ? 9 : list.length}.</p>
       <div class="modal-actions"><button class="btn" data-cancel>Cancel</button></div>`,
      (root, close) => {
        $$('[data-pick]', root).forEach((b) => (b.onclick = () => close(b.dataset.pick)));
        root.addEventListener('keydown', (e) => {
          const n = Number(e.key);
          if (n >= 1 && n <= list.length) {
            e.preventDefault();
            close(list[n - 1].id);
          }
        });
        setTimeout(() => $('[data-pick]', root).focus(), 0);
      },
      { cls: 'narrowish' }
    );
  }

  async function openTenant(id, accountId) {
    const t = tenantById(id);
    if (!t) return;
    if (accountId === undefined) accountId = await chooseAccount(t);
    if (accountId === null) return;
    try {
      await call('tabs:open', { tenantId: id, accountId });
      await loadTenants(); // updates "Last opened"
    } catch (ex) {
      showError(ex);
    }
  }

  async function openTenantAt(id, key) {
    const t = tenantById(id);
    if (!t) return;
    const accountId = await chooseAccount(t);
    if (accountId === null) return;
    try {
      await call('tabs:openAt', { tenantId: id, key, accountId });
      await loadTenants();
    } catch (ex) {
      showError(ex);
    }
  }

  // A person found in the reports: their user page in Entra, or Exchange for mailboxes and contacts.
  async function openUser(hit) {
    const t = tenantById(hit.tenantId);
    if (!t) return toast('That tenant is no longer saved.', { kind: 'error' });
    const accountId = await chooseAccount(t, { verb: 'Open' });
    if (accountId === null) return;
    try {
      const r = await call('tabs:openUser', { tenantId: t.id, accountId, kind: hit.kind, id: hit.id, address: hit.address });
      await loadTenants();
      toast(r.copied ? `Opening ${r.where} for ${t.name}. ${hit.address} is copied: paste it into the search box.` : `Opening ${hit.name} in Entra for ${t.name}.`, { ms: 9000 });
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

  async function copyField(id, field, accountId) {
    try {
      const r = await call('clip:copy', { id, field, accountId: accountId || undefined });
      toast(field === 'password' ? `Password copied. It will be cleared in ${r.clearsInSeconds} seconds.` : 'Email copied.');
    } catch (ex) {
      showError(ex);
    }
  }

  async function deleteTenants(ids) {
    const list = ids.map(tenantById).filter(Boolean);
    if (list.length < 2) return list.length ? deleteTenant(list[0].id) : undefined;
    const names = list.slice(0, 8).map((t) => `<li>${esc(t.name)}</li>`).join('');
    const ok = await confirmBox(
      `Delete ${list.length} tenants?`,
      `<ul class="confirm-list">${names}</ul>${list.length > 8 ? `<span class="muted">and ${list.length - 8} more</span><br />` : ''}Their saved logins go with them. They move to the recycle bin, where you can restore them for 30 days.`,
      `Delete ${list.length} tenants`,
      true
    );
    if (!ok) return;
    const done = [];
    try {
      for (const t of list) {
        await call('tenants:remove', t.id);
        done.push(t.id);
      }
    } catch (ex) {
      showError(ex);
    }
    state.picked.clear();
    await loadTenants();
    renderAll();
    if (!done.length) return;
    toast(`${done.length} tenant${done.length === 1 ? '' : 's'} moved to the recycle bin.`, {
      ms: 9000,
      action: {
        label: 'Undo',
        run: async () => {
          for (const id of done) await call('tenants:restore', id).catch(showError);
          await loadTenants();
          renderAll();
        },
      },
    });
  }

  async function deleteTenant(id) {
    const t = tenantById(id);
    if (!t) return;
    // No "are you sure": it goes to the recycle bin, with Undo straight away (and 30 days to restore).
    try {
      await call('tenants:remove', id);
      await loadTenants();
      renderAll();
      toast(`${t.name} moved to the recycle bin.`, {
        ms: 12000,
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

  // One account in the editor. New accounts get a "new-" id; the vault gives them a real one.
  let newAccountCount = 0;
  function accountEditHtml(a, i) {
    const passkey = a.method === 'passkey';
    return `<fieldset class="acct-edit" data-acc-id="${esc(a.id || `new-${++newAccountCount}`)}">
        <div class="acct-head"><span class="acct-n">${i === 0 ? 'Main account' : `Account ${i + 1}`}</span>
          <span class="grow"></span>
          <button type="button" class="link-btn" data-acc-main ${i === 0 ? 'hidden' : ''} title="Make this the main account: reports sign in with it, and it's used unless you pick another">Make main</button>
          <button type="button" class="link-btn danger-text" data-acc-remove>Remove</button></div>
        <div class="grid2">
          <label>Name <span class="muted small">(optional)</span><input name="a_label" maxlength="60" value="${esc(a.label || '')}" placeholder="Global admin, Break-glass, Shared mailbox" /></label>
          <label>Sign in with
            <select name="a_method"><option value="password" ${passkey ? '' : 'selected'}>Password</option><option value="passkey" ${passkey ? 'selected' : ''}>Passkey or security key</option></select></label>
        </div>
        <div class="grid2">
          <label>Email<input name="a_email" type="email" maxlength="320" value="${esc(a.email || '')}" placeholder="admin@contoso.onmicrosoft.com" /></label>
          <label><span data-pw-label>${passkey ? 'Password <span class="muted small">(kept for copying, never typed)</span>' : 'Password'}</span>
            <div class="inline-row"><input name="a_password" type="password" value="${esc(a.password || '')}" />
            <button type="button" class="btn" data-reveal title="Show or hide the password">Show</button></div>
          </label>
        </div>
        <label class="check" data-allow-row ${passkey ? 'hidden' : ''}><input type="checkbox" name="a_allow" ${a.allowPasskeys ? 'checked' : ''} />
          <span>Also allow a passkey or security key when Microsoft asks for one</span></label>
      </fieldset>`;
  }

  async function editTenant(id) {
    let t = { name: '', domain: '', otherDomains: [], tenantId: '', email: '', password: '', tags: [], notes: '', startUrl: '', allowPasskeys: false, accounts: [] };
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
        <div class="accts-edit">
          <div class="acct-list" data-acc-list>${(t.accounts && t.accounts.length ? t.accounts : [{ method: 'password' }]).map((a, i) => accountEditHtml(a, i)).join('')}</div>
          <button type="button" class="link-btn" data-add-acc>+ Add another account</button>
          <p class="hint">Each account has its own private tab, so two can be open side by side. Choose Passkey for accounts that sign in with Windows Hello, a phone or a security key: TenantHop types the email and Windows asks for the passkey.</p>
        </div>
        <label>Tags <span class="muted small">(separate with commas)</span><input name="tags" maxlength="300" value="${esc(t.tags.join(', '))}" placeholder="Retail, Priority" /></label>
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
        // Accounts: add, remove, make main, show password, passkey or password.
        const accList = $('[data-acc-list]', root);
        const renumber = () => {
          $$('.acct-edit', accList).forEach((fs, i) => {
            $('.acct-n', fs).textContent = i === 0 ? 'Main account' : `Account ${i + 1}`;
            $('[data-acc-main]', fs).hidden = i === 0;
          });
          $('[data-add-acc]', root).hidden = $$('.acct-edit', accList).length >= 10;
        };
        const wireAccount = (fs) => {
          $('[data-reveal]', fs).onclick = (e) => {
            const pw = $('[name=a_password]', fs);
            const showing = pw.type === 'password';
            pw.type = showing ? 'text' : 'password';
            e.currentTarget.textContent = showing ? 'Hide' : 'Show';
          };
          $('[name=a_method]', fs).onchange = (e) => {
            const passkey = e.target.value === 'passkey';
            $('[data-allow-row]', fs).hidden = passkey;
            $('[data-pw-label]', fs).innerHTML = passkey ? 'Password <span class="muted small">(kept for copying, never typed)</span>' : 'Password';
          };
          $('[data-acc-remove]', fs).onclick = () => {
            fs.remove();
            if (!$$('.acct-edit', accList).length) addAccount(false);
            renumber();
          };
          $('[data-acc-main]', fs).onclick = () => {
            accList.prepend(fs);
            renumber();
          };
        };
        const addAccount = (focus = true) => {
          accList.insertAdjacentHTML('beforeend', accountEditHtml({ method: 'password' }, $$('.acct-edit', accList).length));
          const fs = $$('.acct-edit', accList).pop();
          wireAccount(fs);
          renumber();
          if (focus) $('[name=a_label]', fs).focus();
        };
        $$('.acct-edit', accList).forEach(wireAccount);
        renumber();
        $('[data-add-acc]', root).onclick = () => addAccount(true);
        const firstEmail = () => ($('[name=a_email]', accList) || { value: '' }).value;
        let lastLooked = t.domain;
        let pending = null; // a lookup still running when Save is pressed is waited for
        const lookup = (quiet) => (pending = doLookup(quiet).finally(() => (pending = null)));
        const doLookup = async (quiet) => {
          const q = f.domain.value.trim() || firstEmail().trim();
          if (!q) {
            if (!quiet) out.textContent = 'Enter a domain or admin email first.';
            return;
          }
          const shared = !f.domain.value.trim() && sharedEmailDomain(t, firstEmail().trim());
          if (shared) {
            if (!quiet) out.textContent = `Other tenants use @${shared} admin emails too, so it can't tell which tenant this is. Enter this tenant's own domain to look it up.`;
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
          const accounts = $$('.acct-edit', accList).map((fs) => ({
            id: fs.dataset.accId,
            label: $('[name=a_label]', fs).value,
            email: $('[name=a_email]', fs).value,
            password: $('[name=a_password]', fs).value,
            method: $('[name=a_method]', fs).value,
            allowPasskeys: $('[name=a_allow]', fs).checked,
          }));
          const named = accounts.filter((a) => a.email.trim() || a.password || a.label.trim());
          if (named.some((a) => !a.email.trim())) {
            err.textContent = 'Every account needs an email address.';
            return;
          }
          const data = {
            name: f.name.value,
            domain: f.domain.value,
            otherDomains: $$('[data-od-list] input', root).map((i) => i.value.trim()).filter(Boolean),
            tenantId,
            accounts: named,
            tags: f.tags.value,
            startUrl,
            notes: f.notes.value,
          };
          try {
            const r = id ? await call('tenants:update', { id, data }) : await call('tenants:add', data);
            close(r);
          } catch (ex) {
            err.textContent = friendly(ex);
          }
        };
      },
      { cls: 'wide' }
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

  const PAGE_TITLES = { todo: 'To do', tenants: 'All tenants', overview: 'Overview', reports: 'Reports', mail: 'Mail check', activity: 'Activity', settings: 'Settings', bin: 'Recycle bin' };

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
    if (state.page === 'todo') return renderTodo(el);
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
                   <span>${t.finished ? esc(fmtDuration(t.ms)) : t.open ? 'Open now' : 'Time unknown'} in ${t.sessions} session${t.sessions === 1 ? '' : 's'}</span></div></div>`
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
    if (rc) rc.textContent = backups.reports ? `${backups.reports} report${backups.reports === 1 ? '' : 's'} kept in the backups, including any deleted since.` : '';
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
      const done = [r.tenants && `${r.tenants} tenant${r.tenants === 1 ? '' : 's'}`, r.reports && `${r.reports} report${r.reports === 1 ? '' : 's'}`, r.activity && `${r.activity} Activity entries`, r.settings && 'settings'].filter(Boolean);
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

  // ---- one tenant's page: everything about it in one place

  // Why each check matters, in plain words (the same text as the customer summary).
  const whyOf = (id) => ((state.app && state.app.checkWhy) || {})[id] || '';

  // Reports that are this old are shown faded, with their age.
  const isStale = (r) => !!r && daysSince(r.createdAt) > REPORT_OLD_DAYS;

  // How a tenant's report will sign in, so a batch of reports doesn't stall unexpectedly.
  // { level: 'ok'|'info'|'warn'|'bad', text, title }
  function signInNeed(t) {
    const a = accountsOf(t)[0];
    if (!a || !a.email) return { level: 'bad', text: 'No admin account', title: 'Add an admin account with Edit: reports sign in with the first account.' };
    if (tabForTenant(t.id, a.id)) return { level: 'ok', text: 'Signed in', title: 'A tab is open and signed in, so the report starts straight away.' };
    const fail = lastFails()[t.id];
    if (fail) return { level: 'warn', text: 'Failed last time', title: `The last report stopped: ${friendly({ message: fail.error })}${fail.detail ? ` ${fail.detail}` : ''}` };
    if (a.method === 'passkey') return { level: 'warn', text: 'Passkey: needs you', title: 'Signs in with a passkey, so you approve it (Windows Hello, phone or key).' };
    if (!a.hasPassword) return { level: 'warn', text: 'No password: needs you', title: 'No password is saved, so you type it when Microsoft asks.' };
    return { level: 'info', text: 'Password saved, MFA likely', title: 'TenantHop types the email and password. Approve MFA if Microsoft asks.' };
  }

  function lastFails() {
    try {
      return JSON.parse(localStorage.getItem('tenanthop.reportFails') || '{}') || {};
    } catch {
      return {};
    }
  }
  function setLastFail(id, fail) {
    const all = lastFails();
    if (fail) all[id] = fail;
    else delete all[id];
    try {
      localStorage.setItem('tenanthop.reportFails', JSON.stringify(all));
    } catch {
      /* ignore */
    }
  }

  // Jobs a check links to that only look (they change nothing), so the button says so.
  const LOOK_ONLY = new Set(['mbx-rules', 'user-stale']);

  // Jobs offered on a tenant's page, for the requests that come up most.
  const COMMON_JOBS = [
    ['user-pwreset', 'Reset a password'],
    ['user-starter', 'New starter'],
    ['user-leaver', 'Leaver'],
    ['user-hacked', 'Hacked account'],
    ['mail-trace', "Find an email (message trace)"],
    ['mbx-rules', 'Inbox rules and forwarding'],
    ['mbx-perms', 'Mailbox access'],
    ['cal-grant', 'Calendar access'],
  ];

  function openTenantPage(id) {
    if (!tenantById(id)) return;
    if (state.page !== 'tenant') state.pageBack = state.page;
    state.tenantPageId = id;
    state.selectedId = id;
    goPage('tenant');
  }

  function pageTitle() {
    if (state.page === 'tenant') {
      const t = tenantById(state.tenantPageId);
      return t ? esc(t.name) : 'Tenant';
    }
    return PAGE_TITLES[state.page] || '';
  }

  // How to put a licence bought as several subscriptions onto one, so it all renews on one day.
  // Keep the subscription with the most seats; fold each other one in just before it renews,
  // so nothing is paid twice for long and nobody is left without a licence.
  function tidyPlanSteps(subs, now = Date.now()) {
    const live = subs.filter((x) => !x.trial);
    if (live.length < 2) return null;
    const keep = [...live].sort((a, b) => b.seats - a.seats || (b.next || 0) - (a.next || 0))[0];
    const others = live.filter((x) => x !== keep).sort((a, b) => (a.next || Infinity) - (b.next || Infinity));
    const steps = others.map((x) => {
      const by = x.next ? x.next - 7 * 864e5 : null;
      return { by: by && by > now ? by : null, now: !by || by <= now, seats: x.seats, renews: x.next, bought: x.created };
    });
    const total = live.reduce((n, x) => n + x.seats, 0);
    return { keep, steps, total, trials: subs.filter((x) => x.trial) };
  }

  async function tidyPlan(t, lic, r) {
    const plan = tidyPlanSteps(lic.subs);
    if (!plan) return;
    const seat = (n) => `${n} seat${n === 1 ? '' : 's'}`;
    await modal(
      `<div><h2>Tidy-up plan: ${esc(lic.name)}</h2>
        <p class="muted">${esc(t.name)}, from the report ${esc(fmtWhen(r.createdAt))}. ${lic.subs.length} subscriptions, ${seat(plan.total)} in all.</p>
        <p><b>Keep</b> the ${seat(plan.keep.seats)} subscription${plan.keep.created ? ` bought ${esc(shortDate(plan.keep.created))}` : ''}, renewing ${plan.keep.next ? esc(shortDate(plan.keep.next)) : '(date not given)'}. Fold the others into it as each comes up for renewal:</p>
        <ol class="tidy-steps">${plan.steps
          .map(
            (x) => `<li><b>${x.now ? 'Now' : `By ${esc(shortDate(x.by))}`}:</b> add ${seat(x.seats)} to the one you keep, then turn off recurring billing on the ${seat(x.seats)} subscription${x.bought ? ` bought ${esc(shortDate(x.bought))}` : ''}${x.renews ? ` (renews ${esc(shortDate(x.renews))})` : ''}.</li>`
          )
          .join('')}</ol>
        ${plan.trials.length ? `<p class="hint">${plan.trials.length} trial subscription${plan.trials.length === 1 ? ' is' : 's are'} left out: decide whether to buy before ${plan.trials.length === 1 ? 'it ends' : 'they end'}.</p>` : ''}
        <p class="hint">Add the seats first, then turn off renewal, so nobody loses a licence. Seats added to the kept subscription are charged for the rest of its term; doing it in the week before each renewal keeps the overlap short. In the admin centre: Billing, Your products, ${esc(lic.name)}, then the subscription to keep, Buy licenses (or Add licenses); and the other subscription, Recurring billing, Off. If a supplier bills them, ask them to do the same, or to co-term.</p>
        <p class="hint">After the last step, all ${seat(plan.total)} renew together${plan.keep.next ? ` on ${esc(shortDate(plan.keep.next))} each year` : ''}.</p>
        <div class="modal-actions"><button type="button" class="btn" data-copy-plan>Copy as text</button><button type="button" class="btn primary" data-cancel>Close</button></div></div>`,
      (root) => {
        $('[data-copy-plan]', root).onclick = () => {
          const text = [`Tidy-up plan: ${lic.name} (${t.name})`, ...$$('.tidy-steps li', root).map((li, i) => `${i + 1}. ${li.textContent}`)].join('\n');
          call('clip:text', text).then(() => toast('Plan copied.'), showError);
        };
      }
    );
  }

  // Change groups as folded lists. short: the summary keeps only the first few of each group.
  function changeGroupsHtml(groups, short = false) {
    if (!groups.length) return '<p class="muted">Nothing changed.</p>';
    return groups
      .map((g) => {
        const n = g.n != null ? g.n : g.items.length;
        return `<details><summary><b>${esc(g.title)}</b> <span class="muted">${n}</span></summary><ul>${g.items.map((i) => `<li>${esc(i)}</li>`).join('')}${short && n > g.items.length ? `<li class="muted">and ${n - g.items.length} more in the report</li>` : ''}</ul></details>`;
      })
      .join('');
  }

  function renderTenantPage(el) {
    const t = tenantById(state.tenantPageId);
    if (!t) {
      state.page = state.pageBack && state.pageBack !== 'tenant' ? state.pageBack : 'tenants';
      return renderPage();
    }
    const back = state.pageBack && state.pageBack !== 'tenant' ? state.pageBack : 'tenants';
    const mine = state.reports.filter((r) => r.tenantId === t.id && !r.unreadable);
    const r = mine[0] || null;
    const s = (r && r.summary) || {};
    const base = Array.isArray(s.baseline) ? baseOf(t, s) : null;
    const health = healthOf(t);
    const accounts = accountsOf(t);
    const many = accounts.length > 1;
    const open = !!tabForTenant(t.id);
    const job = state.reportJobs[t.id];
    const need = signInNeed(t);
    const prices = monthlyPrices();
    const order = { bad: 0, warn: 1, accepted: 2, unknown: 3, ok: 4 };
    const WORD = { ok: 'Fine', warn: 'Could be better', bad: 'Needs fixing', unknown: 'Not known', accepted: 'Accepted' };

    const checkRow = (b) => {
      const st = b.status;
      const fixable = b.fix && (st === 'bad' || st === 'warn');
      return `<li class="tpc ${esc(st)}"><i class="bdot ${esc(st)}"></i><div class="tpc-b"><div class="tpc-h"><b>${esc(b.label)}</b><span class="tpc-s">${esc(WORD[st] || '')}</span></div>
          <div class="tpc-d">${esc(st === 'accepted' ? `Accepted: ${b.note || 'no reason given'}. ${b.detail || ''}` : b.detail || '')}</div>
          ${whyOf(b.id) && st !== 'ok' ? `<div class="tpc-w">${esc(whyOf(b.id))}</div>` : ''}</div>
          <div class="tpc-a">${fixable ? `<button class="btn small" data-tp-fix="${esc(b.id)}">${LOOK_ONLY.has(b.fix.task) ? 'Look into it…' : 'Fix…'}</button>` : ''}<button class="link-btn" data-tp-check="${esc(b.id)}">Details</button></div></li>`;
    };
    const problems = base ? base.filter((b) => b.status !== 'ok').sort((a, b) => order[a.status] - order[b.status]) : [];
    // Recommended jobs: the report's own findings that a PowerShell job deals with, worst first.
    // Only checks that failed (not accepted, not unknown), each with the job the check names.
    const recs = problems.filter((b) => (b.status === 'bad' || b.status === 'warn') && b.fix && b.fix.task);
    const jobTitle = (id) => (psMenuCache && (psMenuCache.tasks.find((x) => x.id === id) || {}).title) || '';
    if (recs.length && !psMenuCache)
      call('ps:menu')
        .then((m) => {
          psMenuCache = m;
          if (state.page === 'tenant' && state.tenantPageId === t.id && !state.activeTabId) renderTenantPage($('#page'));
        })
        .catch(() => {});
    const fine = base ? base.filter((b) => b.status === 'ok') : [];
    const lic = (s.licenceUse || []).map((l) => ({ ...l, counted: !licenceLeftOut(l) }));
    const renewAll = (s.renewals || []).filter((x) => x.at <= Date.now() + 180 * 864e5 && x.at >= Date.now() - 90 * 864e5);
    const renew = renewAll.filter((x) => x.at >= startOfToday());
    const renewPast = renewAll.filter((x) => x.at < startOfToday()).reverse();
    const gb = (b) => `${(b / 1024 ** 3).toFixed(1)} GB`;

    el.innerHTML = `
      <div class="doc tpage">
        <button class="link-btn tp-back" data-tp-back>${icon('back')}${esc(PAGE_TITLES[back] || 'Back')}</button>
        <div class="tp-head">
          <div class="tp-title">${markEl(t.name, true)}<div><h2>${esc(t.name)}</h2><span class="muted">${esc([t.domain, ...(t.otherDomains || [])].filter(Boolean).join(', ') || t.email || '')}</span></div></div>
          <div class="tp-actions">
            <button class="btn primary" data-tp-open>${icon('signin')}${open ? 'Switch to tab' : many ? 'Sign in…' : 'Sign in'}</button>
            <button class="btn" data-tp-ps>${icon('terminal')}PowerShell…</button>
            <button class="btn" data-run-report="${esc(t.id)}" ${job ? 'disabled' : ''}>${job ? 'Report running…' : 'Run report'}</button>
            ${r ? `<button class="btn" data-ropen="${esc(r.id)}">Open report</button>` : ''}
            ${r && base ? `<button class="btn" data-rclient="${esc(r.id)}" title="A short summary in plain words, to send to the client">Summary PDF…</button>` : ''}
            <button class="btn" data-tp-edit>Edit</button>
          </div>
        </div>
        ${health.length ? `<div class="hbs">${badgesHtml(health, { reportId: r ? r.id : '' })}</div>` : ''}
        ${
          (s.urgent || []).length
            ? `<div class="urgent-box"><div class="ub-h">${icon('alert')}<b>Look at ${s.urgent.length === 1 ? 'this' : 'these'} today</b><span class="muted small">Often a sign that someone else got into an account. Check ${s.urgent.length === 1 ? 'it was' : 'they were'} meant to happen.</span></div><ul>${s.urgent.map((u) => `<li><span>${esc(u)}</span><button class="link-btn" data-ropen="${esc(r.id)}" data-part="changes">Open report</button></li>`).join('')}</ul></div>`
            : ''
        }
        ${
          job
            ? `<div class="banner">${icon('list')}<span>${esc(reportJobLine(job, { compact: true }))}</span></div>`
            : !r
              ? `<div class="banner">${icon('list')}<span>No report yet. A report fills this page in: security checks, licences, renewals and more. <span class="muted">${esc(need.text)}.</span></span><button class="btn small primary" data-run-report="${esc(t.id)}">Run report</button></div>`
              : isStale(r)
                ? `<div class="banner stale-b">${icon('alert')}<span>The newest report is ${daysSince(r.createdAt)} days old, so this page may be out of date.</span><button class="btn small" data-run-report="${esc(t.id)}">Run it again</button></div>`
                : ''
        }
        <div class="tp-grid${isStale(r) ? ' stale' : ''}">
          <div class="tp-main">
            <section class="tp-sec"><div class="tp-sh"><h3>Security checks</h3>${base ? `<span class="muted small">${problems.filter((b) => b.status === 'bad').length} to fix, ${problems.filter((b) => b.status === 'warn').length} could be better, ${fine.length} fine</span>` : ''}</div>
              ${
                base
                  ? `${problems.length ? `<ul class="tpc-list">${problems.map(checkRow).join('')}</ul>` : '<p class="muted">Every check that could be read is fine.</p>'}
                    ${fine.length ? `<details class="tp-fine"><summary>${fine.length} fine</summary><ul class="tpc-list">${fine.map(checkRow).join('')}</ul></details>` : ''}`
                  : `<p class="muted">${r ? 'This report was made before security checks were added. Run it again.' : 'Run a report to see them.'}</p>`
              }
            </section>
            ${
              Array.isArray(s.changeGroups) || mine.length > 1
                ? `<section class="tp-sec"><div class="tp-sh"><h3>What changed</h3>${
                    mine.length > 1
                      ? `<label class="muted small tp-since">since <select data-tp-since class="autow">${mine
                          .slice(1)
                          .map((x, i) => `<option value="${esc(x.id)}" ${i === 0 ? 'selected' : ''}>${i === 0 ? 'the report before' : 'the report'} (${esc(fmtWhen(x.createdAt))})</option>`)
                          .join('')}</select></label>`
                      : `<span class="muted small">since ${esc(shortDate(s.changesSince))}</span>`
                  }</div><div data-tp-changes>${changeGroupsHtml(s.changeGroups || [], true)}</div></section>`
                : ''
            }
            ${
              lic.length
                ? `<section class="tp-sec"><div class="tp-sh"><h3>Licences</h3><button class="link-btn" data-prices>Prices…</button></div>${(s.licenceSubs || [])
                    .map((x) => `<div class="tidy"><span>${esc(x.name)} is split over ${x.subs.length} subscriptions renewing on ${new Set(x.subs.map((y) => (y.next ? new Date(y.next).toDateString() : '?'))).size} dates.</span><button class="btn small" data-tidy="${esc(x.name)}">Tidy-up plan…</button></div>`)
                    .join('')}<table class="list"><colgroup><col /><col class="c-num" /><col class="c-num" /><col class="c-num" /><col class="c-num" /></colgroup>
                    <thead><tr><th>Licence</th><th class="num">Owned</th><th class="num">In use</th><th class="num">Spare</th><th class="num">A month</th></tr></thead><tbody>${lic
                      .map((l) => {
                        const cost = l.counted ? (l.spare + l.blocked) * (prices[l.name] || 0) : 0;
                        return `<tr class="${l.counted ? '' : 'uncounted'}"><td>${esc(l.name)}${l.counted ? '' : ` <span class="hb">${esc(licenceKind(l))}</span>`}${l.blocked ? ` <span class="muted small">${l.blocked} on blocked users</span>` : ''}</td><td class="num">${l.total}</td><td class="num">${l.used}</td><td class="num">${l.spare ? (l.counted ? `<span class="warn-text">${l.spare}</span>` : l.spare) : ''}</td><td class="num">${cost ? esc(money(cost)) : '<span class="muted">—</span>'}</td></tr>`;
                      })
                      .join('')}</tbody></table></section>`
                : ''
            }
          </div>
          <div class="tp-side">
            ${
              s.score
                ? `<section class="tp-sec"><div class="tp-sh"><h3>Secure Score</h3></div><div class="tp-score"><b class="${s.score.pct < 40 ? 'bad-t' : s.score.pct < 60 ? 'warn-text' : ''}">${s.score.pct}%</b><span class="muted small">${s.score.current} of ${s.score.max}</span></div>${scoreSpark(t.id)}</section>`
                : ''
            }
            <section class="tp-sec"><div class="tp-sh"><h3>Recommended jobs</h3>${r && base ? `<span class="muted small">from the report ${esc(fmtWhen(r.createdAt))}</span>` : ''}</div>
              ${
                !base
                  ? `<p class="muted small">${r ? 'Run the report again for recommendations.' : 'Run a report for recommendations.'}</p>`
                  : recs.length
                    ? `<ul class="tp-recs">${recs
                        .map(
                          (x) => `<li class="${esc(x.status)}"><i class="bdot ${esc(x.status)}"></i><div><button class="link-btn tp-rec" data-tp-fix="${esc(x.id)}">${esc(jobTitle(x.fix.task) || x.label)}</button><span class="muted small" title="${esc(x.label)}">${esc(x.detail || x.label)}</span></div></li>`
                        )
                        .join('')}</ul>`
                    : '<p class="muted small">Nothing the report found needs a job. Accepted exceptions are left out.</p>'
              }
              <div class="dsec">Other jobs</div>
              <div class="tp-jobs">${COMMON_JOBS.map(([id, label]) => `<button class="btn small" data-tp-job="${esc(id)}">${esc(label)}</button>`).join('')}<button class="btn small" data-tp-ps>All jobs…</button></div></section>
            ${(() => {
              // Renewals and billing in one place: what needs doing, the dates, who pays.
              const items = r ? comingSoon(s) : [];
              if (!r && !renew.length && !renewPast.length) return '';
              return `<section class="tp-sec" id="tp-money"><div class="tp-sh"><h3>Renewals and billing</h3>${r ? `<button class="link-btn" data-ropen="${esc(r.id)}" data-part="billing">Open in the report</button>` : ''}</div>
                ${items.length ? `<div class="dsec">Coming up</div>${comingUpList(items, null, r)}` : ''}
                <div class="dsec">Renewals</div>${renew.length ? '' : '<p class="muted small">Nothing renews or ends in the next 6 months.</p>'}<ul class="tp-mini">${renew
                    .map((x) => `<li><span>${esc(x.name)}${x.total ? ` <span class="muted small">${x.total} seat${x.total === 1 ? '' : 's'}</span>` : ''}</span><span class="${x.state ? 'bad-t' : x.autoRenew === false || x.at - Date.now() <= 30 * 864e5 ? 'warn-text' : 'muted'}">${x.state === 'expired' ? 'Expired' : x.state === 'lapsing' ? 'Not renewed' : x.trial ? `Trial ends ${esc(shortDate(x.at))}` : x.autoRenew === false ? `Ends ${esc(shortDate(x.at))} (auto-renew off)` : x.autoRenew === true ? `Renews ${esc(shortDate(x.at))}` : `Renews or ends ${esc(shortDate(x.at))}`}</span></li>`)
                    .join('')}</ul>${
                    renewPast.length
                      ? `<details class="past-renew"><summary>Past renewals, last 3 months <span class="muted">(${renewPast.length})</span></summary><ul class="tp-mini">${renewPast
                          .map((x) => `<li><span>${esc(x.name)}${x.total ? ` <span class="muted small">${x.total} seat${x.total === 1 ? '' : 's'}</span>` : ''}</span><span class="muted">${x.state === 'expired' ? 'Expired' : x.state === 'lapsing' ? 'Not renewed' : x.trial ? 'Trial ended' : x.autoRenew === false ? 'Ended' : x.autoRenew === true ? 'Renewed' : 'Renewed or ended'} ${esc(shortDate(x.at))}</span></li>`)
                          .join('')}</ul></details>`
                      : ''
                  }
                ${r ? `<div class="dsec">Billing</div>${billingSection(s.billing)}` : ''}</section>`;
            })()}
            ${
              (s.mailboxFull || []).length
                ? `<section class="tp-sec"><div class="tp-sh"><h3>Mailboxes nearly full</h3></div><ul class="tp-mini">${s.mailboxFull
                    .map((m) => `<li><span title="${esc(m.address)}">${esc(m.name)}</span><span><span class="fill ${m.pct >= 95 ? 'bad' : 'warn'}"><i data-pct="${Math.min(100, Number(m.pct) || 0)}"></i></span> ${m.pct}% <span class="muted small">of ${esc(gb(m.quota))}</span></span></li>`)
                    .join('')}</ul></section>`
                : ''
            }
            <section class="tp-sec"><div class="tp-sh"><h3>${many ? 'Accounts' : 'Admin account'}</h3><span class="hb ${esc(need.level)}" title="${esc(need.title)}">${esc(need.text)}</span></div>
              ${accounts.length ? `<ul class="accts">${accounts.map((a) => accountRowHtml(t, a, many)).join('')}</ul>` : '<p class="muted">No account saved. Use Edit to add one.</p>'}
              <div class="dsec">Open in</div>
              <div class="centres">${state.portals.filter((p) => p.key !== 'm365').map((p) => `<button data-portal="${esc(p.key)}" title="${esc(p.label)}">${esc(p.short)}</button>`).join('')}</div>
              <dl class="tp-dl"><dt>Tenant ID</dt><dd>${t.tenantId ? esc(t.tenantId) : t.domain || t.email ? '<button class="link-btn" data-lookup>Look up</button>' : '<span class="muted">Add a domain to look it up</span>'}</dd>${t.tags.length ? `<dt>Tags</dt><dd>${t.tags.map(esc).join(', ')}</dd>` : ''}</dl>
            </section>
            ${mine.length ? `<section class="tp-sec"><div class="tp-sh"><h3>Reports</h3></div><ul class="tp-mini">${mine.slice(0, 5).map((x) => `<li><button class="link-btn" data-ropen="${esc(x.id)}">${esc(fmtWhen(x.createdAt))}</button><span class="muted small">${x.summary && x.summary.issues != null ? `${x.summary.issues} to check` : ''}</span></li>`).join('')}</ul></section>` : ''}
            ${t.notes ? `<section class="tp-sec"><div class="tp-sh"><h3>Notes</h3></div><div class="dnotes">${esc(t.notes)}</div></section>` : ''}
          </div>
        </div>
      </div>`;
    paint(el);
    paintMeters(el);
    wireReportButtons(el);
    $('[data-tp-back]', el).onclick = () => goPage(back);
    $('[data-tp-open]', el).onclick = () => openTenant(t.id);
    $$('[data-tp-ps]', el).forEach((b) => (b.onclick = () => powerShellMenu(t.id)));
    $$('[data-tp-job]', el).forEach((b) => (b.onclick = () => powerShellMenu(t.id, { task: b.dataset.tpJob, values: {} })));
    $('[data-tp-edit]', el).onclick = () => editTenant(t.id);
    $$('[data-copy]', el).forEach((b) => (b.onclick = () => copyField(t.id, b.dataset.copy, b.dataset.acc)));
    $$('[data-acc-open]', el).forEach((b) => (b.onclick = () => openTenant(t.id, b.dataset.accOpen)));
    $$('[data-portal]', el).forEach((b) => (b.onclick = () => openTenantAt(t.id, b.dataset.portal)));
    const lk = $('[data-lookup]', el);
    if (lk) lk.onclick = () => lookupAndSave(t);
    const rows = overviewRows().filter((x) => Array.isArray(x.s.baseline));
    for (const x of rows) x.base = baseOf(x.t, x.s);
    const me = rows.find((x) => x.t.id === t.id);
    $$('[data-tp-check]', el).forEach((b) => (b.onclick = () => me && baselineDetail(me, b.dataset.tpCheck, rows)));
    $$('[data-tp-fix]', el).forEach(
      (b) =>
        (b.onclick = () => {
          const v = me && me.base.find((x) => x.id === b.dataset.tpFix);
          if (v && v.fix) powerShellMenu(t.id, v.fix);
        })
    );
    $$('[data-prices]', el).forEach((b) => (b.onclick = () => licencePrices(overviewRows())));
    $$('[data-tidy]', el).forEach(
      (b) =>
        (b.onclick = () => {
          const x = (s.licenceSubs || []).find((y) => y.name === b.dataset.tidy);
          if (x) tidyPlan(t, x, r);
        })
    );
    // Compare with any earlier report.
    const since = $('[data-tp-since]', el);
    if (since && r)
      since.onchange = async () => {
        const box = $('[data-tp-changes]', el);
        box.innerHTML = '<p class="muted">Comparing…</p>';
        try {
          const c = await call('reports:compare', { older: since.value, newer: r.id });
          box.innerHTML = changeGroupsHtml(c.groups);
        } catch (ex) {
          box.innerHTML = `<p class="muted">${esc(friendly(ex))}</p>`;
        }
      };
  }

  // ---- Coming up: cards, app sign-ins, domain names and unused seats, when they're near.
  // How near counts as near depends on the kind; items stay until they're dealt with.
  const COMING_KIND = { card: 'Card', app: 'App sign-in', domain: 'Domain name', seats: 'Unused seats' };
  function comingSoon(s, now = Date.now()) {
    const D = 864e5;
    const prices = monthlyPrices();
    return (s.comingUp || [])
      .filter((x) => {
        if (x.kind === 'card') return x.at > now - 30 * D && (x.before ? x.at < now + 90 * D : x.at < now + 30 * D);
        if (x.kind === 'app') return x.at > now - 60 * D && x.at < now + 30 * D;
        if (x.kind === 'domain') return x.at > now - 30 * D && x.at < now + 60 * D;
        if (x.kind === 'seats') return x.at > now && x.at < now + 14 * D;
        return false;
      })
      .map((x) => {
        const gone = x.at <= now;
        let when = gone ? `${x.kind === 'card' ? 'Expired' : 'Ran out'} ${shortDate(x.at)}` : `${x.kind === 'seats' ? 'Renews' : x.kind === 'card' ? 'Expires' : 'By'} ${shortDate(x.at)}`;
        let extra = '';
        if (x.kind === 'card' && x.before) extra = `${x.before.name} renews ${shortDate(x.before.at)}: update the card first or the payment fails.`;
        const done = x.kind === 'seats' && x.lowered != null && x.lowered >= x.spare;
        if (x.kind === 'seats') {
          const left = x.spare - (x.lowered || 0);
          const save = (prices[x.licence] || 0) * (done ? x.spare : left);
          extra = done
            ? `Nothing to do: it renews with ${x.renewSeats != null ? `${x.renewSeats} seat${x.renewSeats === 1 ? '' : 's'}` : 'fewer seats'}${save ? `, saving ${money(save)} a month` : ''}.`
            : `${save ? `Saves ${money(save)} a month. ` : ''}In the admin centre: Billing, Your products, ${x.licence}, lower the number of licences before it renews.${x.lowered == null ? " (Whether it's already been lowered can only be seen when Microsoft's billing can be read for the tenant.)" : ''}`;
        }
        if (x.kind === 'domain') extra = 'Renew it with the registrar, or email and the website stop when it lapses.';
        if (x.kind === 'app') extra = 'Make a new secret or certificate in Entra (App registrations) and put it into the app.';
        return { ...x, gone, when, extra, level: done ? 'ok' : gone || (x.kind === 'card' && x.before) || x.at < now + 7 * D ? 'bad' : 'warn' };
      });
  }

  function comingUpList(items, t, r) {
    return `<ul class="coming">${items
      .map(
        (x) => `<li class="${x.level}"><i class="bdot ${x.level}"></i><div><b>${esc(x.text)}</b> <span class="${x.level === 'bad' ? 'bad-t' : x.level === 'ok' ? 'muted' : 'warn-text'} small">${esc(x.when)}</span>${t ? ` <span class="muted small">${esc(t.name)}</span>` : ''}<br><span class="muted small">${esc(x.extra)}</span></div>${r ? `<button class="link-btn" data-ropen="${esc(r.id)}" data-part="${x.kind === 'card' || x.kind === 'seats' ? 'billing' : x.kind === 'app' ? 'admins' : 'overview'}">Open</button>` : ''}</li>`
      )
      .join('')}</ul>`;
  }

  function ovComingUp(rows) {
    const all = rows.flatMap((x) => comingSoon(x.s).map((c) => ({ ...c, t: x.t, r: x.r }))).sort((a, b) => a.at - b.at);
    if (!all.length) return '<p class="muted">Nothing coming up in any tenant.</p>';
    return `<p class="hint">From each tenant's newest report: cards that expire before a renewal, app secrets and certificates that run out within 30 days, domain names due within 60 days, and unused seats on subscriptions that renew within 2 weeks (seats can usually only be lowered at renewal).</p>
      ${all.map((c) => comingUpList([c], c.t, c.r)).join('')}`;
  }

  // ---- Monthly client summaries
  function monthNow() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }

  // In the first 10 days of a month, until they're made or skipped for the month.
  function monthlyBanner(rows) {
    if (!rows.some((x) => Array.isArray(x.s.baseline)) || new Date().getDate() > 10) return '';
    const key = monthNow();
    let skipped = '';
    try {
      skipped = localStorage.getItem('tenanthop.monthlySkip') || '';
    } catch {
      /* ignore */
    }
    if ((state.app && state.app.monthlyMade === key) || skipped === key) return '';
    const last = new Date();
    last.setDate(0);
    return `<div class="banner">${icon('list')}<span>Monthly client summaries for ${esc(last.toLocaleString('en-GB', { month: 'long' }))} aren't made yet. <span class="muted">Run reports first for the newest figures.</span></span>
      <button class="btn small primary" data-monthly-make>Make them</button><button class="btn small" data-monthly-skip>Not this month</button></div>`;
  }

  async function makeMonthly(el) {
    toast('Choose a folder for the monthly summaries…', { ms: 60000 });
    try {
      const r = await call('reports:monthlyPdfs', null);
      if (!r) return toast('Not made.');
      state.app = await call('app:state');
      toast(`${r.made} monthly summar${r.made === 1 ? 'y' : 'ies'} saved${r.skipped.length ? `. Left out (no report with checks yet): ${r.skipped.slice(0, 5).join(', ')}${r.skipped.length > 5 ? ` and ${r.skipped.length - 5} more` : ''}` : ''}.`, { ms: 10000 });
      if (el) renderOverview(el);
    } catch (ex) {
      showError(ex);
    }
  }

  // ---- To do: everything that needs action, across every tenant, worst first
  // A short hash, so the saved marks (Done, Not now, Ignore) hold no names or addresses.
  function todoHash(text) {
    let h = 0x811c9dc5;
    for (const ch of String(text)) h = Math.imul(h ^ ch.codePointAt(0), 16777619) >>> 0;
    return h.toString(36);
  }

  const TODO_LEVELS = [
    ['bad', 'Do now'],
    ['warn', 'Soon'],
    ['info', 'When you have time'],
  ];

  // Every item, hidden or not. Each says what's wrong, why, and the one thing to do about it.
  function todoItems() {
    const rows = overviewRows();
    const now = Date.now();
    const D = 864e5;
    const out = [];
    const add = (t, kind, subject, x) => out.push({ key: `${t.id}|${kind}|${todoHash(subject)}`, kind, t, ...x });
    for (const x of rows) {
      const { t, r, s } = x;
      for (const u of s.urgent || [])
        add(t, 'change', u, { level: 'bad', r, title: u, detail: 'Often a sign that someone else got into an account. Check it was meant to happen.', act: { label: 'Open report', part: 'changes' } });
      if (Array.isArray(s.baseline)) {
        x.base = baseOf(t, s);
        for (const b of x.base.filter((y) => y.status === 'bad' || y.status === 'warn'))
          add(t, 'check', b.id, { level: b.status, r, title: b.detail || b.label, detail: `Security check: ${b.label}.${whyOf(b.id) ? ` ${whyOf(b.id)}` : ''}`, check: { x, id: b.id }, act: { label: b.fix ? 'Fix…' : 'Details…' } });
      }
      for (const name of s.expired || []) add(t, 'expired', name, { level: 'bad', r, title: `${name} has expired`, detail: "People who had it have lost what it gives them. Renew it, or remove it from them.", act: { label: 'Open report', part: 'licences' } });
      for (const name of s.lapsing || []) add(t, 'lapsing', name, { level: 'warn', r, title: `${name} wasn't renewed`, detail: "It still works for now (Microsoft's grace period), then it's turned off.", act: { label: 'Open report', part: 'licences' } });
      for (const c of comingSoon(s, now).filter((y) => y.level !== 'ok'))
        add(t, 'coming', `${c.kind}|${c.text}|${c.at}`, { level: c.level, r, at: c.at, title: c.text, when: c.when, detail: c.extra, act: { label: 'Open report', part: c.kind === 'card' || c.kind === 'seats' ? 'billing' : c.kind === 'app' ? 'admins' : 'overview' } });
      for (const l of s.renewals || []) {
        if (l.state || l.at < now) continue;
        if (l.trial && l.at <= now + 14 * D) add(t, 'trial', `${l.name}|${l.at}`, { level: 'warn', r, at: l.at, title: `${l.name}: the trial ends ${shortDate(l.at)}`, detail: "Buy it before then if they want to keep it, or it stops working.", act: { label: 'Open report', part: 'licences' } });
        else if (!l.trial && l.autoRenew === false && l.at <= now + 30 * D) add(t, 'ends', `${l.name}|${l.at}`, { level: 'warn', r, at: l.at, title: `${l.name} ends ${shortDate(l.at)}`, detail: `${l.total ? `${l.total} seat${l.total === 1 ? '' : 's'}. ` : ''}Auto-renew is off. Turn it back on in the admin centre if they still need it.`, act: { label: 'Open report', part: 'billing' } });
      }
      for (const m of (s.mailboxFull || []).filter((y) => y.pct >= 95))
        add(t, 'full', m.address || m.name, { level: 'warn', r, title: `${m.name}'s mailbox is ${m.pct}% full`, detail: 'A full mailbox stops receiving mail. Archive old mail, or give it more room.', act: { label: 'Open report', part: 'mailboxes' } });
    }
    // Reports to run: one line each for old reports and none at all, not one per tenant.
    const ALL = { id: 'all', name: '' };
    const stale = rows.filter((x) => isStale(x.r));
    const never = state.tenants.filter((t) => !rows.some((x) => x.t.id === t.id));
    const names = (list) => `${list.slice(0, 6).map((t) => t.name).join(', ')}${list.length > 6 ? ` and ${list.length - 6} more` : ''}.`;
    if (stale.length)
      add(ALL, 'stale', stale.map((x) => x.r.id).join(','), { level: 'info', title: `${stale.length} report${stale.length === 1 ? ' is' : 's are'} over ${REPORT_OLD_DAYS} days old`, detail: names(stale.map((x) => x.t)), act: { label: 'Run reports…', many: stale.map((x) => x.t.id), manyTitle: `Reports over ${REPORT_OLD_DAYS} days old` } });
    if (never.length)
      add(ALL, 'noreport', never.map((t) => t.id).join(','), { level: 'info', title: `${never.length} tenant${never.length === 1 ? ' has' : 's have'} no report yet`, detail: names(never), act: { label: 'Run reports…', many: never.map((t) => t.id), manyTitle: 'Tenants with no report' } });
    for (const t of state.tenants) {
      for (const a of accountsOf(t).filter(passwordIsOld)) add(t, 'password', `${a.id}|${a.pwSince || ''}`, { level: 'info', title: `Saved password is ${passwordAge(a).text} old`, detail: `${accountName(a)}. Change it at Microsoft, then save the new one with Edit.`, act: { label: 'Edit…', edit: true } });
    }
    const rank = { bad: 0, warn: 1, info: 2 };
    return out.sort((a, b) => rank[a.level] - rank[b.level] || (a.at || Infinity) - (b.at || Infinity) || a.t.name.localeCompare(b.t.name));
  }

  // Hidden for now: ignored, put off for a week, or done (until a newer report still finds it).
  function todoHidden(item, now = Date.now()) {
    const m = ((state.app && state.app.todo) || {})[item.key];
    if (!m) return null;
    if (m.m === 'ignored') return 'Ignored';
    if (m.m === 'later') return m.until > now ? `Not now, back ${shortDate(m.until)}` : null;
    if (m.m === 'done') return (item.r ? item.r.createdAt <= m.at : now - m.at < 7 * 864e5) ? 'Done' : null;
    return null;
  }

  function renderTodo(el) {
    const all = todoItems();
    const q = (state.todoFilter || '').trim().toLowerCase();
    const match = (x) => !q || `${x.t.name} ${x.title} ${x.detail}`.toLowerCase().includes(q);
    const shown = all.filter((x) => !todoHidden(x) && match(x));
    const hidden = all.filter((x) => todoHidden(x) && match(x));
    const row = (x, why) => `<li class="todo-i ${x.level}" data-key="${esc(x.key)}">
        <i class="bdot ${x.level === 'info' ? 'unknown' : x.level}"></i>
        <div class="todo-b">
          <div class="todo-h">${x.t.id === 'all' ? '' : `<button class="link-btn nm" data-todo-tenant="${esc(x.t.id)}" title="Open ${esc(x.t.name)}'s page">${markEl(x.t.name)}${esc(x.t.name)}</button>`}<b>${esc(x.title)}</b>${x.when ? ` <span class="muted small">${esc(x.when)}</span>` : ''}</div>
          ${x.detail ? `<div class="muted small">${esc(x.detail)}</div>` : ''}
        </div>
        <div class="todo-a">${
          why
            ? `<span class="muted small">${esc(why)}</span><button class="btn small" data-todo-mark="">Undo</button>`
            : `<button class="btn small primary" data-todo-act>${esc(x.act.label)}</button><button class="btn small" data-todo-mark="done" title="Hide it. It comes back if a newer report still finds it">Done</button><button class="btn small" data-todo-mark="later" title="Hide it for a week">Not now</button>${
                x.kind === 'check' ? '<button class="btn small" data-todo-accept title="Accept it as a known exception for this tenant. It then shows as accepted everywhere, including the PDFs">Accept…</button>' : '<button class="btn small" data-todo-mark="ignored" title="Hide it for good. Show hidden brings it back">Ignore</button>'
              }`
        }</div></li>`;
    const groups = TODO_LEVELS.map(([lv, name]) => [name, shown.filter((x) => x.level === lv)]).filter(([, l]) => l.length);
    el.innerHTML = `
      <div class="doc">
        <div class="doc-head">
          <div class="dt"><h2>To do</h2><p class="muted">What needs doing across every tenant, worst first, from each tenant's newest report.</p></div>
          <div class="row"><input type="search" class="todo-find" placeholder="Filter by tenant or words" value="${esc(state.todoFilter || '')}" aria-label="Filter the list" /><button class="btn" data-run-many>Run reports…</button></div>
        </div>
        ${startChecklistHtml()}
        <div id="weekly"></div>
        ${
          groups.length
            ? groups.map(([name, list]) => `<section class="todo-g"><h3>${esc(name)} <span class="muted">${list.length}</span></h3><ul class="todo">${list.map((x) => row(x)).join('')}</ul></section>`).join('')
            : `<div class="today calm">${q ? 'Nothing matches the filter.' : state.tenants.length ? 'Nothing to do. Everything the newest reports found is sorted.' : 'Add a tenant and run a report to fill this in.'}</div>`
        }
        ${hidden.length ? `<details class="todo-hidden" ${state.todoShowHidden ? 'open' : ''}><summary>Hidden <span class="muted">(${hidden.length})</span></summary><ul class="todo">${hidden.map((x) => row(x, todoHidden(x))).join('')}</ul></details>` : ''}
      </div>`;
    paint(el);
    drawWeekly();
    wireStartChecklist(el);
    $('[data-run-many]', el).onclick = () => runManyDialog();
    const find = $('.todo-find', el);
    find.oninput = () => {
      state.todoFilter = find.value;
      const pos = find.selectionStart;
      renderTodo(el);
      const f = $('.todo-find', el);
      f.focus();
      f.setSelectionRange(pos, pos);
    };
    const det = $('.todo-hidden', el);
    if (det) det.ontoggle = () => (state.todoShowHidden = det.open);
    const itemOf = (b) => all.find((x) => x.key === b.closest('[data-key]').dataset.key);
    $$('[data-todo-tenant]', el).forEach((b) => (b.onclick = () => openTenantPage(b.dataset.todoTenant)));
    $$('[data-todo-act]', el).forEach(
      (b) =>
        (b.onclick = () => {
          const x = itemOf(b);
          if (!x) return;
          if (x.check) return baselineDetail(x.check.x, x.check.id, [...new Set(todoItems().filter((y) => y.check).map((y) => y.check.x))]).then(() => state.page === 'todo' && renderTodo(el));
          if (x.act.many) return runManyDialog({ only: x.act.many, title: x.act.manyTitle, lead: 'Tick the ones to run.' });
          if (x.act.edit) return editTenant(x.t.id);
          openReport(x.r.id, x.act.part);
        })
    );
    $$('[data-todo-accept]', el).forEach(
      (b) =>
        (b.onclick = () => {
          const x = itemOf(b);
          if (x && x.check) baselineDetail(x.check.x, x.check.id).then(() => state.page === 'todo' && renderTodo(el));
        })
    );
    $$('[data-todo-mark]', el).forEach(
      (b) =>
        (b.onclick = async () => {
          const x = itemOf(b);
          if (!x) return;
          try {
            state.app.todo = await call('todo:set', { key: x.key, mark: b.dataset.todoMark || null });
            renderTodo(el);
            updateTodoCount();
          } catch (ex) {
            showError(ex);
          }
        })
    );
  }

  // The number on the To do button: things to do now and soon.
  function updateTodoCount() {
    const b = $('.menu [data-go=todo]');
    if (!b) return;
    let n = 0;
    try {
      n = todoItems().filter((x) => x.level !== 'info' && !todoHidden(x)).length;
    } catch {
      n = 0;
    }
    b.innerHTML = `To do${n ? `<span class="ct bad">${n}</span>` : ''}`;
  }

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
  const BASE_GROUP = { mfa: 'Sign-in', adminMfa: 'Sign-in', legacy: 'Sign-in', admins: 'Accounts', adminsSeparate: 'Accounts', staleUsers: 'Accounts', staleGuests: 'Accounts', appConsent: 'Accounts', guestInvites: 'Accounts', smtpAuth: 'Mail', mail: 'Mail', dmarc: 'Mail', forwarding: 'Mail', audit: 'Logging', unifiedAudit: 'Logging', licences: 'Other', score: 'Other' };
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
      return `<p class="empty">No reports with security checks yet.</p>${noBase.length ? `<p><button class="btn primary" data-run-missing="${esc(noBase.map((t) => t.id).join(','))}">Run ${noBase.length} report${noBase.length === 1 ? '' : 's'}</button></p>` : ''}`;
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
          ? `<ul class="tp-mini">${off.map((o) => `<li><span>${esc(o.name)}${o.seats ? ` <span class="muted small">${o.seats} seat${o.seats === 1 ? '' : 's'}</span>` : ''}</span><span class="warn-text">Off, ends ${esc(shortDate(o.at))}</span></li>`).join('')}</ul>`
          : `<span class="muted small">On for ${b.active ? `all ${b.active} subscription${b.active === 1 ? '' : 's'}` : 'everything'}</span>`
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
      const ago = days < 0 ? `${-days} day${days === -1 ? '' : 's'} ago` : days === 0 ? 'today' : `in ${days} day${days === 1 ? '' : 's'}`;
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
        // Redraw whichever page it was opened from (Overview, To do or the tenant page).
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

  // Shows a tenant on the Tenants page, selected.
  function showTenant(id) {
    state.selectedId = id;
    goPage('tenants');
    requestAnimationFrame(() => {
      const row = $(`.trow[data-id="${CSS.escape(id)}"]`);
      if (row) row.scrollIntoView({ block: 'nearest' });
    });
  }

  async function runReportsFor(ids, { weekly = false } = {}) {
    const list = ids.filter((id) => tenantById(id) && !state.reportJobs[id]);
    if (!list.length) return;
    try {
      await call('reports:runMany', weekly ? { ids: list, weekly: true } : list);
      toast(`${list.length} report${list.length === 1 ? '' : 's'} queued.`);
    } catch (ex) {
      showError(ex);
    }
  }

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

  // The record to add or change, laid out the way DNS hosts ask for it: type, name, value.
  // Name and value each have their own Copy. Most DNS hosts add the domain to the name
  // themselves, so the short name comes first; the full one is there for hosts that want it.
  function changeBlock(c, domain) {
    const full = c.host === '@' ? domain : `${c.host}.${domain}`;
    const verb = c.action === 'ADD' ? `Add a new ${esc(c.type)} record:` : c.action === 'REPLACE' ? `Change the existing ${esc(c.type)} record to:` : `Edit the ${esc(c.type)} record, starting from:`;
    const copy = (v, what) => `<button class="btn small" data-copy-text="${esc(v)}" data-copy-what="${esc(what)}">Copy</button>`;
    const nameHint =
      c.host === '@'
        ? `The domain itself. Some DNS hosts want <code>@</code>, others want the name left blank.`
        : `Most DNS hosts add the domain on the end themselves, so enter just this; the full name there would become <code>${esc(full)}.${esc(domain)}</code>. Only if the host asks for the full name: <code>${esc(full)}</code> ${copy(full, 'Full name')}`;
    return `<div class="mc-where">${verb}</div>
      <dl class="mc-rec">
        <dt>Type</dt><dd><code>${esc(c.type)}</code></dd>
        <dt>Name</dt><dd><div class="mc-fix-value"><code class="wrap">${esc(c.host)}</code>${copy(c.host, 'Name')}</div><span class="muted small">${nameHint}</span></dd>
        <dt>${c.type === 'CNAME' ? 'Value (points to)' : 'Value'}</dt><dd><div class="mc-fix-value"><code class="wrap">${esc(c.value)}</code>${copy(c.value, 'Value')}</div></dd>
        <dt>TTL</dt><dd><span class="muted">Leave as it is, or 1 hour (3600)</span></dd>
      </dl>`;
  }

  // The tenant a domain belongs to, for "Open DKIM settings" in the right session.
  function tenantForDomain(domain, r) {
    if (r && r.source && r.source.tenantId) return state.tenants.find((t) => t.id === r.source.tenantId) || null;
    const d = String(domain || '').toLowerCase();
    return state.tenants.find((t) => [t.domain, ...(t.otherDomains || [])].some((x) => String(x || '').toLowerCase() === d)) || null;
  }

  const MC_PAGES = { dkim: ['Open DKIM settings', 'https://security.microsoft.com/authentication?viewid=DKIM'], domains: ['Open Domains', 'https://admin.microsoft.com/#/Domains'] };

  function stepsBlock(a, domain, r) {
    if (!a.steps || !a.steps.length) return '';
    const page = MC_PAGES[a.portal];
    const t = page ? tenantForDomain(domain, r) : null;
    const open = page
      ? t
        ? `<button class="btn small primary" data-mc-open="${esc(a.portal)}" data-tenant="${esc(t.id)}">${esc(page[0])} for ${esc(t.name)}</button>`
        : `<span class="muted small">${esc(page[1])}</span> <button class="btn small" data-copy-text="${esc(page[1])}" data-copy-what="Link">Copy link</button>`
      : '';
    return `<ol class="mc-steps">${a.steps.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>${open ? `<div class="mc-open">${open}</div>` : ''}`;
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

  function mailCard(m, r) {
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
          ${a.change ? `<div class="mc-change">${changeBlock(a.change, m.domain)}</div>` : ''}
          ${a.how ? `<p class="mc-how">${esc(a.how)}</p>` : ''}
          ${stepsBlock(a, m.domain, r)}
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
      ${r.results.map((m) => mailCard(m, r)).join('')}`;
    $$('[data-copy-text]', box).forEach(
      (b) =>
        (b.onclick = () =>
          call('clip:text', b.dataset.copyText)
            .then(() => toast(b.dataset.copyWhat ? `${b.dataset.copyWhat} copied.` : 'Copied.'))
            .catch(showError))
    );
    $$('[data-mc-open]', box).forEach(
      (b) =>
        (b.onclick = () => openTenantAt(b.dataset.tenant, b.dataset.mcOpen))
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
      const line = $('.tpage .banner span');
      if (isNew || !line) renderTenantPage($('#page'));
      else line.textContent = reportJobLine(j, { compact: true });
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
           <div class="row"><label class="check flat">Open on <select data-start-page class="autow"><option value="todo" ${startPage() === 'todo' ? 'selected' : ''}>To do (once there's a report)</option><option value="overview" ${startPage() === 'overview' ? 'selected' : ''}>the Overview (once there's a report)</option><option value="tenants" ${startPage() === 'tenants' ? 'selected' : ''}>the tenant list</option></select></label></div>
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
            <select data-weekly-mode class="autow" ${weekly.day < 0 ? 'disabled' : ''}><option value="remind" ${weekly.mode === 'remind' ? 'selected' : ''}>Remind me</option><option value="auto" ${weekly.mode === 'auto' ? 'selected' : ''}>Run them when TenantHop is open</option></select></div>
           <p class="hint">On that day, or the first time TenantHop is open after it, every tenant without a report that week is due. A reminder shows on the Tenants and Overview pages. Reports only run while TenantHop is open, and a tenant that needs you to sign in waits for you.</p>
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
           <div class="row">${a.update ? `<button class="btn small primary" data-upd-install>${a.update.canInstall ? `Update now to ${esc(a.update.version)}` : `Download ${esc(a.update.version)}`}</button>` : ''}<button class="btn small" data-upd-now>Check now</button><button class="btn small" data-changelog>What's new</button></div>`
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
        toast(`Everything saved, with ${r.reports} report${r.reports === 1 ? '' : 's'} (${mb < 1 ? '<1' : Math.round(mb)} MB).`, { ms: 9000 });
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
        `${r.added} tenant${r.added === 1 ? '' : 's'} added`,
        r.matched ? `${r.matched} already here` : '',
        `${r.reports} report${r.reports === 1 ? '' : 's'}`,
        r.activity ? `${r.activity} Activity entries` : '',
        r.settings ? 'settings filled in' : '',
      ].filter(Boolean);
      toast(`Imported: ${parts.join(', ')}.`, { ms: 12000 });
      return;
    }
    await loadTenants();
    renderAll();
    toast(
      `Imported ${r.added} tenant${r.added === 1 ? '' : 's'}${r.updated ? `. Added the login to ${r.updated} tenant${r.updated === 1 ? '' : 's'} that had none` : ''}${r.skipped ? `. Skipped ${r.skipped} already saved or without a name` : ''}.`,
      { ms: 9000 }
    );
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
      { label: 'To do', run: () => goPage('todo') },
      { label: 'All tenants', run: () => goPage('tenants') },
      { label: 'Overview', run: () => goPage('overview') },
      { label: 'Reports', run: () => goPage('reports') },
      { label: 'Mail check', run: () => goPage('mail') },
      { label: 'Activity', run: () => goPage('activity') },
      { label: 'Settings', run: () => goPage('settings') },
      { label: 'Recycle bin', run: () => goPage('bin') },
      { label: 'Import tenants', run: importFlow },
      { label: 'Export everything', run: exportFull },
      { label: 'Export tenants (encrypted)', run: exportEncrypted },
      { label: 'Theme: light', run: () => setTheme('light') },
      { label: 'Theme: dark', run: () => setTheme('dark') },
      { label: 'Theme: match system', run: () => setTheme('system') },
      { label: 'Check for updates', run: checkUpdatesNow },
      { label: "What's new", run: showChangelog },
      { label: 'Keyboard shortcuts', keys: '?', run: showShortcuts },
    ];
    if (state.tabs.length) list.push({ label: 'Close all tenant tabs', run: () => call('tabs:closeAll').catch(showError) });
    if (a.needsPassword) list.push({ label: 'Lock TenantHop', run: lockNow });
    return list;
  }

  // Pages and parts of pages, so typing "billing" or "backups" goes straight there.
  function goOverview(tab, section) {
    state.overviewTab = tab;
    try {
      localStorage.setItem('tenanthop.ovtab', tab);
    } catch {
      /* ignore */
    }
    goPage('overview');
    if (section) whenDrawn(() => $(`#ov-${section}`));
  }

  function goSettings(title) {
    goPage('settings');
    whenDrawn(() => {
      const h = $$('#page .section h3').find((x) => x.textContent.trim() === title);
      return h && h.closest('.section');
    });
  }

  // Scrolls to a part of a page once it's drawn (leaving a tenant tab takes a moment).
  function whenDrawn(find, tries = 25) {
    const el = find();
    if (el) return el.scrollIntoView({ block: 'start' });
    if (tries > 0) setTimeout(() => whenDrawn(find, tries - 1), 40);
  }

  const PLACES = [
    { label: 'To do', sub: 'What needs doing, across every tenant', words: 'todo tasks actions fix problems list', run: () => goPage('todo') },
    { label: 'Tenants', sub: 'The tenant list', words: 'clients list all', run: () => goPage('tenants') },
    { label: 'Security checks', sub: 'Overview', words: 'security baseline mfa checks score audit smtp dmarc forwarding guests', run: () => goOverview('security') },
    { label: 'Licences', sub: 'Overview: unused licences and what they cost', words: 'licenses unused spare seats cost waste prices', run: () => goOverview('licences') },
    { label: 'Changes', sub: 'Overview: what changed since the last report', words: 'changes changed new admins history', run: () => goOverview('changes') },
    { label: 'Coming up', sub: 'Overview: Renewals and billing', words: 'coming up expiring expiry card app secrets certificates domains due', run: () => goOverview('money', 'comingup') },
    { label: 'Renewals', sub: 'Overview: Renewals and billing', words: 'renewals renew subscriptions trials auto-renew autorenew ends dates', run: () => goOverview('money', 'renewals') },
    { label: 'Billing', sub: 'Overview: who pays and the card on file', words: 'billing card payment pays invoice billed', run: () => goOverview('money', 'billing') },
    { label: 'Mailboxes nearly full', sub: 'Overview', words: 'mailboxes full storage quota size space', run: () => goOverview('mailboxes') },
    { label: 'Reports', sub: 'Every saved report', words: 'reports history saved search people', run: () => goPage('reports') },
    { label: 'Run reports for several tenants', sub: '', words: 'run reports many several all weekly', run: () => runManyDialog() },
    { label: 'Mail check', sub: 'SPF, DKIM, DMARC and MX for any domain', words: 'mail check dns spf dkim dmarc mx records domain', run: () => goPage('mail') },
    { label: 'Activity', sub: 'Time in each tenant, and PowerShell jobs', words: 'activity time sessions log powershell jobs history', run: () => goPage('activity') },
    { label: 'Recycle bin', sub: 'Deleted tenants, for 30 days', words: 'bin deleted restore trash recycle', run: () => goPage('bin') },
    { label: 'Settings: Backups', sub: 'Make, restore and copy backups', words: 'backups backup restore copy folder', run: () => goSettings('Backups') },
    { label: 'Settings: Reports', sub: 'Weekly reports, keeping old reports, notifications', words: 'weekly schedule keep notifications reports settings', run: () => goSettings('Reports') },
    { label: 'Settings: Your company', sub: 'Name and logo on client PDFs', words: 'company logo brand name pdf', run: () => goSettings('Your company') },
    { label: 'Settings: Import and export', sub: 'Move to another computer, Bitwarden, CSV', words: 'import export move computer bitwarden csv', run: () => goSettings('Import and export') },
    { label: 'Settings: Security', sub: 'App password, locking, closing unused tabs', words: 'password lock app security idle shared page files cache', run: () => goSettings('Security') },
    { label: 'Settings: Appearance', sub: 'Theme, text size, start page', words: 'theme dark light text size bigger font start page appearance', run: () => goSettings('Appearance') },
    { label: 'Licence prices', sub: 'What each licence costs you', words: 'prices price cost licence license currency', run: () => (goOverview('licences'), setTimeout(() => licencePrices(overviewRows()), 80)) },
    { label: 'Monthly client summaries', sub: 'A PDF for each client', words: 'monthly summaries client pdf month', run: () => makeMonthly() },
  ];

  function paletteItems(query, people = []) {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const groups = [];
    const last = words[words.length - 1] || '';
    const wantsReport = words.length >= 2 && last.length >= 3 && 'report'.startsWith(last);
    const wantsPs = words.length >= 2 && !wantsReport && (['ps', 'cli', 'pwsh', 'shell'].includes(last) || (last.length >= 3 && 'powershell'.startsWith(last)));
    const wantsPage = words.length >= 2 && !wantsReport && !wantsPs && ['page', 'details', 'info'].includes(last);
    const portal = words.length >= 2 && !wantsReport && !wantsPs && !wantsPage ? portalFor(last) : null;
    const tWords = portal || wantsReport || wantsPs || wantsPage ? words.slice(0, -1) : words;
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
    if (wantsPage) {
      groups.push({
        title: 'Tenant page',
        items: matches.slice(0, 6).map((t) => ({ mark: t.name, label: `${esc(t.name)} <em>page</em>`, sub: 'Everything about it on one page', run: () => openTenantPage(t.id) })),
      });
    }
    if (wantsPs) {
      groups.push({
        title: 'PowerShell',
        items: matches.slice(0, 6).map((t) => ({ mark: t.name, label: `${esc(t.name)} <em>PowerShell</em>`, sub: 'Jobs and a connected window', run: () => powerShellMenu(t.id) })),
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
    } else if (!portal && !wantsReport && !wantsPs) {
      const places = PLACES.filter((p) => words.every((w) => `${p.label} ${p.words}`.toLowerCase().includes(w)));
      if (places.length) groups.push({ title: 'Go to', items: places.slice(0, 6).map((p) => ({ icon: 'cmd', label: esc(p.label), sub: esc(p.sub), run: p.run })) });
      groups.push({ title: 'Tenants', items: matches.slice(0, 8).map(tenantItem) });
      // Only people whose name or mailbox name matches, not everyone at a matching domain.
      const pq = query.trim().toLowerCase();
      const known = people.filter((h) => tenantById(h.tenantId) && (String(h.name).toLowerCase().includes(pq) || String(h.address).split('@')[0].toLowerCase().includes(pq)));
      if (known.length) {
        groups.push({
          title: 'People in the latest reports',
          items: known.slice(0, 8).map((h) => ({
            mark: h.tenantName,
            label: `${esc(h.name)} <em>${esc(h.address)}</em>`,
            sub: `${esc(h.tenantName)} · ${/mailbox|contact/i.test(h.kind) ? `${esc(h.kind)}, opens Exchange` : `${esc(h.kind)}, opens Entra`}`,
            run: () => openUser(h),
          })),
        });
      }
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
      `<div class="pq">${icon('search')}<input id="pq" placeholder="A tenant, a page (billing, backups), or a person's name" autocomplete="off" spellcheck="false" /></div>
       <div class="plist" id="plist"></div>
       <div class="pfoot">Enter opens. Type a page or setting to go there. Add an admin centre after a tenant's name (contoso exchange) to open it. People come from each tenant's newest report.</div>`,
      (root, close) => {
        const input = $('#pq', root);
        const box = $('#plist', root);
        // People are looked up in the saved reports as you type (3 letters or more).
        let people = [];
        let peopleFor = '';
        let peopleTimer = null;
        const findPeople = () => {
          clearTimeout(peopleTimer);
          const q = input.value.trim();
          if (q.length < 3) {
            people = [];
            peopleFor = '';
            return;
          }
          if (q === peopleFor) return;
          peopleTimer = setTimeout(async () => {
            let hits = [];
            try {
              hits = await call('reports:search', q);
            } catch {
              /* locked or no reports: no people */
            }
            if (input.value.trim() !== q || !root.isConnected) return;
            people = hits;
            peopleFor = q;
            draw();
          }, 180);
        };
        const draw = () => {
          groups = paletteItems(input.value, input.value.trim() === peopleFor ? people : []);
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
          findPeople();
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
    updateTodoCount();
  }

  refreshState().catch((ex) => {
    document.body.textContent = friendly(ex);
  });
})();
