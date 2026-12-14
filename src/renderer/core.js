'use strict';
// TenantHop window: shared by every other file: helpers, messages, accounts, health badges, state, the status bar, dialogs, and the setup and unlock screens.
// The window's files share one set of names; index.html loads them in order (core.js first).
// The window talks to the rest of the app only through window.tenanthop (see preload.js).

const api = window.tenanthop;
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// ------------------------------------------------------------ helpers

// "1 tenant", "3 tenants": a count and the word that goes with it (many defaults to one + "s").
// The same as plural() in src/words.js.
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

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

// true when version a is higher than version b ("1.2.0" > "1.1.9"). A test build sorts before
// its release ("2.7.0-beta.1" < "2.7.0"); the same rule as isNewer() in src/updates.js.
function isNewerVersion(a, b) {
  const split = (v) => {
    const [main, pre] = String(v).replace(/^v/, '').split('-');
    return { n: main.split('.').map(Number), pre: pre || null };
  };
  const x = split(a);
  const y = split(b);
  for (let i = 0; i < 3; i++) if ((x.n[i] || 0) !== (y.n[i] || 0)) return (x.n[i] || 0) > (y.n[i] || 0);
  if (x.pre === y.pre) return false;
  if (x.pre === null) return true;
  if (y.pre === null) return false;
  const [xa, xn] = [x.pre.replace(/\d+$/, ''), Number((x.pre.match(/\d+$/) || [0])[0])];
  const [ya, yn] = [y.pre.replace(/\d+$/, ''), Number((y.pre.match(/\d+$/) || [0])[0])];
  return xa === ya ? xn > yn : xa > ya;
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
  if (s.urgent && s.urgent.length) out.push({ level: 'bad', text: `${plural(s.urgent.length, 'change')} to check`, title: `${s.urgent.join('\n')}\n\nChanges like these are often a sign that someone else got into an account. Check each one was meant to happen. Click to see them in the report.`, part: 'changes' });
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
        if (startPage() === 'overview' && state.reports.some((r) => !r.unreadable) && state.page === 'tenants') state.page = 'overview';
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
    return localStorage.getItem('tenanthop.start') === 'tenants' ? 'tenants' : 'overview';
  } catch {
    return 'overview';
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
