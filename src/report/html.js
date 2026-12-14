'use strict';
// Tenant report: the small pieces every part of the report is built from: escaping, dates, sizes, tables, notes and bars.

const DAY = 864e5;

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n) => String(n).padStart(2, '0');
function date(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}
function dateTime(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  return `${date(ms)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function size(bytes) {
  if (bytes == null) return '';
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(bytes >= 10 * 1024 ** 3 ? 0 : 1)} GB`;
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
const num = (n) => (n == null ? '' : Number(n).toLocaleString('en-GB'));
const plural = (n, one, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;

// A table cell: shown text plus the value it sorts by.
const cell = (html, sort) => ({ html, sort: sort == null ? '' : sort });
const text = (s) => cell(esc(s), String(s ?? '').toLowerCase());
const when = (ms, withTime) => cell(ms ? `<span class="nw">${esc(withTime ? dateTime(ms) : date(ms))}</span>` : '<span class="dim">Never</span>', ms || 0);
const maybeWhen = (ms) => cell(ms ? `<span class="nw">${esc(date(ms))}</span>` : '', ms || 0);
const tag = (label, kind = '') => `<span class="tag ${kind}">${esc(label)}</span>`;

/**
 * cols: [{label, num?, wide?}], rows: [[cell...]]
 * Tables sort by clicking a heading and filter with the box above them.
 */
function table(id, cols, rows, { empty = 'Nothing to show.', filter = true } = {}) {
  if (!rows.length) return `<p class="empty">${esc(empty)}</p>`;
  const head = cols.map((c, i) => `<th data-col="${i}" class="${c.num ? 'num' : ''}${c.wide ? ' wide' : ''}${c.tight ? ' tight' : ''}"><button type="button">${esc(c.label)}</button></th>`).join('');
  const body = rows
    .map((r) => `<tr>${r.map((c, i) => `<td class="${cols[i].num ? 'num' : ''}" data-v="${esc(c.sort)}">${c.html}</td>`).join('')}</tr>`)
    .join('');
  const tools = filter && rows.length > 8 ? `<div class="tools"><input type="search" placeholder="Filter" data-filter="${id}" aria-label="Filter this table"><span class="count" data-count="${id}">${num(rows.length)}</span></div>` : '';
  return `${tools}<div class="tw"><table id="${id}"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

// What each part of the report is called, for the "Not included" list.
const PART_NAMES = {
  org: 'Company details',
  licences: 'Licences',
  renewals: 'Licence renewal dates',
  secureScore: 'Secure Score',
  users: 'Users',
  signins: 'Last sign-in times',
  roles: 'Admin roles',
  mfa: 'MFA methods',
  groups: 'Groups',
  devices: 'Devices in Entra ID',
  intune: 'Intune devices',
  security: 'Security defaults',
  ca: 'Conditional Access policies',
  exchange: 'Exchange Online (mailboxes, contacts, mail settings and recent mail)',
  mailboxes: 'Mailboxes',
  mailboxSizes: 'Mailbox sizes',
  protocols: 'Mail app settings per mailbox',
  permissions: 'Shared mailbox access',
  contacts: 'Contacts and mail users',
  mobile: 'Phones and tablets',
  mailflow: 'Mail flow rules and connectors',
  dkim: 'DKIM signing',
  mailSettings: 'Exchange settings',
  mailChecks: 'Mail domain checks',
  recentMail: 'Recent mail',
  billing: 'Billing',
  apps: 'App secrets and certificates',
  domainExpiry: 'Domain name renewals',
};
const TAB_OF = {
  org: 'overview', security: 'overview', ca: 'overview', secureScore: 'overview', licences: 'licences', renewals: 'licences', users: 'users', signins: 'users', roles: 'admins', mfa: 'admins',
  groups: 'groups', devices: 'devices', intune: 'devices', mobile: 'devices', exchange: 'mailboxes', mailboxes: 'mailboxes', mailboxSizes: 'mailboxes',
  protocols: 'mailboxes', permissions: 'mailboxes', contacts: 'contacts', billing: 'billing', apps: 'admins', domainExpiry: 'overview', mailflow: 'mail', mailChecks: 'mail', dkim: 'mail', mailSettings: 'mail', recentMail: 'recent',
};
const P1 = 'Microsoft Entra ID P1, which comes with Microsoft 365 Business Premium, E3 and E5';

// How to get a missing part, in plain words.
function howToFix(key, kind) {
  if (kind === 'licence') {
    if (key === 'intune') return 'Nothing is wrong. This tenant doesn\'t have Intune, which comes with Microsoft 365 Business Premium, E3 and E5.';
    return `Nothing is wrong. This needs ${P1}, and this tenant doesn't have it.`;
  }
  if (kind === 'permission' && key === 'secureScore') {
    return 'Run the report again signed in as a Global Administrator (or Security Reader) and accept the updated permissions when Microsoft asks. If the screen doesn\'t appear, grant admin consent for Microsoft Graph Command Line Tools in the Entra admin centre.';
  }
  if (kind === 'permission') {
    return 'Run the report again signed in as a Global Administrator. If you already are, the permissions were probably accepted for your account only: in the Entra admin centre go to Enterprise applications, open Microsoft Graph Command Line Tools, choose Permissions, and click Grant admin consent.';
  }
  if (kind === 'exchange') return 'Run the report again. If it keeps happening, check that the account has an Exchange admin role (Global Administrators do) and that the tenant has Exchange Online.';
  if (kind === 'info') return '';
  if (kind === 'none') return "Microsoft hasn't worked out a Secure Score for this tenant yet. New tenants get one within a day or two.";
  return 'Microsoft returned an error, which is usually temporary. Run the report again.';
}

// The parts that couldn't be included, with why and how to fix each.
function missingParts(d) {
  const kinds = d.noteKinds || {};
  return Object.keys(d.notes)
    .filter((k) => kinds[k] !== 'info')
    .map((k) => ({ key: k, name: PART_NAMES[k] || k, why: d.notes[k], kind: kinds[k] || 'error', fix: howToFix(k, kinds[k] || 'error'), tab: TAB_OF[k] || 'overview' }));
}

function note(d, ...keys) {
  const kinds = d.noteKinds || {};
  return keys
    .filter((k) => d.notes[k])
    .map((k) => {
      const fix = howToFix(k, kinds[k] || (d.noteKinds ? 'error' : 'info'));
      return `<p class="note">${esc(d.notes[k])}${fix ? `<span class="fix">${esc(fix)}</span>` : ''}</p>`;
    })
    .join('');
}

function facts(list) {
  return `<dl class="facts">${list
    .filter(([, v]) => v !== '' && v != null)
    .map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${v}</dd></div>`)
    .join('')}</dl>`;
}

function bar(used, total) {
  if (!total) return '';
  const pct = Math.min(100, Math.round((used / total) * 100));
  return `<span class="bar${used > total ? ' over' : pct >= 100 ? ' full' : ''}"><i style="width:${pct}%"></i></span>`;
}

function mfaCell(u) {
  if (!u || !u.mfa) return cell('<span class="dim">Unknown</span>', 'zz');
  if (!u.mfa.registered) return cell(tag('None set up', 'bad'), '0');
  const list = u.mfa.methods.filter((m) => !/password reset only|App password/.test(m));
  return cell(esc(list.join(', ')), `1${list.join(',')}`);
}

module.exports = { DAY, bar, cell, date, dateTime, esc, facts, maybeWhen, mfaCell, missingParts, note, num, plural, size, table, tag, text, when };
