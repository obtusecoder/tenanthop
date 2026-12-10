'use strict';
const { baseline, licenceUse, weeklyScores, mailboxUse, renewals } = require('./baseline');
// Turns collected tenant data into one self-contained HTML page: no web fonts,
// no outside files, so a saved copy opens the same anywhere, offline.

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

// ------------------------------------------------------------------ sections

function overview(d, meta) {
  const users = d.users.filter((u) => !u.guest);
  const licensed = users.filter((u) => u.licences.length).length;
  const guests = d.users.length - users.length;
  const blocked = users.filter((u) => !u.enabled).length;
  const byType = (t) => d.mailboxes.filter((m) => m.type === t).length;
  const ga = d.roles.find((r) => r.name === 'Global Administrator');
  const o = d.org || {};
  const domains = d.domains
    .filter((x) => x.verified)
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || Number(a.isInitial) - Number(b.isInitial) || a.name.localeCompare(b.name))
    .map((x) => `${esc(x.name)}${x.isDefault ? ' <span class="dim">(default)</span>' : ''}${x.type === 'Federated' ? ' <span class="dim">(federated)</span>' : ''}${domainRenewal(d, x.name)}`)
    .join('<br>');
  const caOn = d.security.caPolicies ? d.security.caPolicies.filter((p) => p.state === 'On').length : null;

  const figures = [
    ['Users', num(users.length), `${num(licensed)} licensed${blocked ? `, ${num(blocked)} blocked` : ''}`, 'users'],
    ['Guests', num(guests), '', 'users'],
    ['Admins', num(new Set(d.roles.flatMap((r) => r.members.filter((m) => m.kind === 'user').map((m) => m.id))).size), ga ? `${ga.members.length} Global` : '', 'admins'],
    ['Mailboxes', d.notes.mailboxes || d.notes.exchange ? '—' : num(d.mailboxes.length), d.mailboxes.length ? `${byType('User')} user, ${byType('Shared')} shared` : '', 'mailboxes'],
    ['Groups', num(d.groups.length), '', 'groups'],
    ['Devices', num(d.devices.length), d.managedDevices.length ? `${num(d.managedDevices.length)} in Intune` : '', 'devices'],
  ];

  const checks = d.checks.length
    ? `<ul class="checks">${d.checks.map((c) => `<li class="${c.level}"><a href="#${c.tab}">${esc(c.text)}</a></li>`).join('')}</ul>`
    : '<p class="empty">Nothing stood out.</p>';

  const lic = d.licences.filter((l) => !l.free);
  return `
    <div class="figures">${figures.map(([k, v, sub, t]) => `<a class="fig" href="#${t}"><b>${v}</b><span>${esc(k)}</span>${sub ? `<em>${esc(sub)}</em>` : ''}</a>`).join('')}</div>
    ${changesSection(meta.changes)}
    <div class="cols">
      <div>
        <section><h2>Things to check</h2>${checks}</section>
        ${notIncluded(d)}
      </div>
      <section><h2>Company</h2>${note(d, 'org')}${facts([
        ['Name', esc(o.name || meta.tenantName)],
        ['Tenant ID', o.id ? `<span class="mono">${esc(o.id)}</span>` : ''],
        ['Domains', domains],
        ['Created', esc(date(o.created))],
        ['Country', esc(o.country)],
        ['Address', esc(o.address)],
        ['Technical contacts', esc((o.techContacts || []).join(', '))],
        ['Directory sync', o.dirSync ? `On${o.lastDirSync ? `, last ran ${esc(dateTime(o.lastDirSync))}` : ''}` : 'Off (cloud only)'],
        ['Security defaults', d.security.securityDefaults == null ? '' : d.security.securityDefaults ? 'On' : 'Off'],
        ['Conditional Access', caOn == null ? `<span class="dim">${esc(d.notes.ca || 'Not available')}</span>` : `${plural(caOn, 'policy', 'policies')} on${d.security.caPolicies.length > caOn ? `, ${d.security.caPolicies.length - caOn} off or report-only` : ''}`],
      ])}</section>
    </div>
    ${secureScore(d)}
    ${baselineSection(d)}
    ${lic.length ? `<section><h2>Paid licences</h2>${licenceTable(lic, 'ov-lic', false, d.generatedAt)}</section>` : ''}
    ${
      d.security.caPolicies && d.security.caPolicies.length
        ? `<section><h2>Conditional Access policies</h2>${table('ca', [{ label: 'Policy', wide: true }, { label: 'State' }, { label: 'Changed' }], d.security.caPolicies.map((p) => [text(p.name), cell(p.state === 'On' ? tag('On', 'good') : p.state === 'Off' ? tag('Off') : tag(p.state, 'warn'), p.state), maybeWhen(p.modified)]), { filter: false })}</section>`
        : ''
    }`;
}

// What changed since this tenant's previous report.
function changesSection(ch) {
  if (!ch) return '';
  const since = esc(date(ch.since));
  if (!ch.count) return `<section id="changes"><h2>Changes since ${since}</h2><p class="empty">Nothing changed since the last report.</p></section>`;
  const SHOW = 8;
  const group = (g) => {
    const first = g.items.slice(0, SHOW).map((x) => `<li>${esc(x)}</li>`).join('');
    const rest = g.items.slice(SHOW);
    return `<div class="chg"><h3>${esc(g.title)} <span class="dim">${g.items.length}</span></h3><ul>${first}</ul>${
      rest.length ? `<details><summary>${rest.length} more</summary><ul>${rest.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></details>` : ''
    }</div>`;
  };
  return `<section id="changes"><h2>Changes since ${since} <span class="dim">${ch.count}</span></h2><div class="chgs">${ch.groups.map(group).join('')}</div></section>`;
}

function notIncluded(d) {
  const parts = missingParts(d);
  if (!parts.length) return '';
  return `<section id="missing"><h2>Not included <span class="dim">${parts.length}</span></h2>
    <ul class="missing">${parts
      .map((p) => `<li><a href="#${p.tab}"><b>${esc(p.name)}</b></a>${p.kind === 'licence' ? '' : `<span class="why">${esc(p.why)}</span>`}${p.fix ? `<span class="fix">${esc(p.fix)}</span>` : ''}</li>`)
      .join('')}</ul></section>`;
}

function licenceTable(list, id, filter = true, now = Date.now()) {
  const hasDates = list.some((l) => l.nextDate !== undefined);
  const status = (l) => {
    if (l.subStatus === 'Replaced') return `<span class="mute" title="Its subscription ended, but everyone who has it also has another licence in use (${esc((l.replacedBy || []).join(', '))}). Microsoft deletes it in time; you can also remove it from those users.">Ended, users have another licence</span>`;
    if (l.subStatus === 'Expired') return tag(l.stranded ? `Expired: ${l.stranded} user${l.stranded === 1 ? '' : 's'} with no other licence` : 'Expired', 'bad');
    if (l.subStatus === 'Warning') return tag('Expired, still working for now', 'warn');
    if (l.warning) return tag(`${l.warning} expiring`, 'warn');
    if (l.suspended) return tag(`${l.suspended} suspended`, 'bad');
    if (l.trial) return tag('Trial');
    const over = l.used > l.total && l.total > 0 ? tag(`${l.used - l.total} more assigned than owned`, 'warn') : '';
    if (l.oldSeats) return `<span class="mute" title="Microsoft keeps a subscription that ended for a while before deleting it. These seats were on it: they aren't the ones in use, and aren't charged.">Active (${plural(l.oldSeats, 'seat')} on a subscription that ended)</span>${over ? `<br>${over}` : ''}`;
    if (over) return over;
    return /Enabled/i.test(l.status) || !l.status ? '' : tag(l.status, 'warn');
  };
  // Every date the licence renews on (subscriptions in use), with the seats renewing that day.
  const renews = (l) => {
    if (!l.nextDate || l.subStatus === 'Replaced') return cell('', 0);
    const byDay = new Map();
    for (const x of (l.subs || []).filter((y) => !y.ended && y.next)) {
      const k = new Date(x.next).toDateString();
      const e = byDay.get(k) || { at: x.next, seats: 0 };
      e.seats += x.seats;
      byDay.set(k, e);
    }
    const days = [...byDay.values()].sort((a, b) => a.at - b.at);
    const line = (at, seats) => `<span class="nw${at - now <= 30 * DAY ? ' warn-t' : ''}">${esc(date(at))}</span>${seats != null ? ` <span class="dim">${plural(seats, 'seat')}</span>` : ''}`;
    if (days.length <= 1) return cell(line(l.nextDate, null), l.nextDate);
    return cell(`<span class="dates">${days.map((x) => line(x.at, x.seats)).join('<br>')}</span>`, l.nextDate);
  };
  return table(
    id,
    [
      { label: 'Licence', wide: true },
      { label: 'Assigned', num: true },
      { label: 'Owned', num: true },
      { label: '', tight: true },
      { label: 'Spare', num: true },
      ...(hasDates ? [{ label: 'Renews or ends' }] : []),
      { label: 'Status' },
    ],
    list.map((l) => [
      cell(`${esc(l.name)}${l.name !== l.code ? `<span class="sub">${esc(l.code)}</span>` : ''}`, l.name.toLowerCase()),
      cell(num(l.used), l.used),
      cell(num(l.total), l.total),
      cell(bar(l.used, l.total), l.total ? l.used / l.total : 0),
      cell(l.total - l.used > 0 && !l.free ? `<b>${num(l.total - l.used)}</b>` : num(Math.max(0, l.total - l.used)), l.total - l.used),
      ...(hasDates ? [renews(l)] : []),
      cell(status(l), l.subStatus || l.status),
    ]),
    { filter }
  );
}

// "renew by 3 Mar 2027" after a domain, from the public registries, if it's the registered name.
function domainRenewal(d, name) {
  const x = (d.domainExpiry || []).find((e) => e.domain === String(name).toLowerCase());
  if (!x || !x.expires) return '';
  const now = d.generatedAt || Date.now();
  const soon = x.expires < now + 60 * DAY;
  return ` <span class="${soon ? 'warn-t' : 'dim'}">${x.expires < now ? 'ran out' : 'renew by'} ${esc(date(x.expires))}${x.registrar ? `, ${esc(x.registrar)}` : ''}</span>`;
}

// Apps that sign in with a secret or certificate, soonest to run out first.
function appCredsPart(d) {
  const list = d.appCreds || [];
  if (!list.length) return d.notes.apps ? `<section><h2>App secrets and certificates</h2>${note(d, 'apps')}</section>` : '';
  const now = d.generatedAt || Date.now();
  const KIND = { secret: 'Secret', certificate: 'Certificate', sso: 'Single sign-on certificate' };
  return `<section><h2>App secrets and certificates <span class="dim">${list.length}</span></h2>
    <p class="lead small">Scanners, accounts software, backup tools and other apps sign in to Microsoft 365 with a secret or certificate that runs out. When it does, the app stops working until a new one is made (Entra admin centre, App registrations, the app, Certificates &amp; secrets) and put into the app. The date shown is the latest one the app has.</p>
    ${table(
      'appcreds',
      [{ label: 'App', wide: true }, { label: 'Kind' }, { label: 'Runs out' }, { label: 'Status' }],
      list.map((c) => [
        cell(esc(c.app), c.app.toLowerCase()),
        cell(esc(KIND[c.kind] || c.kind), c.kind),
        cell(`<span class="nw">${esc(date(c.end))}</span>`, c.end),
        cell(c.end <= now ? tag('Ran out', 'bad') : c.end < now + 30 * DAY ? tag('Within 30 days', 'warn') : c.end < now + 90 * DAY ? '<span class="dim">Within 90 days</span>' : '<span class="mute">OK</span>', c.end),
      ]),
      { filter: list.length > 10 }
    )}</section>`;
}

function admins(d) {
  const byId = new Map(d.users.map((u) => [u.id, u]));
  if (!d.roles.length) return (note(d, 'roles') || '<p class="empty">No admin roles found.</p>') + appCredsPart(d);
  return (
    note(d, 'roles', 'mfa') +
    d.roles
      .map(
        (r, i) => `<section><h2>${esc(r.name)} <span class="dim">${r.members.length}</span></h2>${table(
          `role${i}`,
          [{ label: 'Name', wide: true }, { label: 'Username' }, { label: 'MFA methods' }, { label: 'Sign-in' }, { label: 'Password changed' }],
          r.members.map((m) => {
            const u = byId.get(m.id);
            return [
              cell(`${esc(m.name)}${m.kind === 'app' ? ' ' + tag('App') : m.kind === 'group' ? ' ' + tag('Group') : ''}`, m.name.toLowerCase()),
              text(m.upn),
              m.kind === 'user' ? mfaCell(u) : cell('', ''),
              cell(u ? (u.enabled ? 'Allowed' : tag('Blocked', 'bad')) : '', u ? Number(u.enabled) : ''),
              u ? maybeWhen(u.passwordChanged) : cell('', ''),
            ];
          }),
          { filter: false }
        )}</section>`
      )
      .join('') +
    appCredsPart(d)
  );
}

function users(d, now) {
  const hasSignIn = d.users.some((u) => u.lastSignIn !== undefined);
  const hasMfa = d.users.some((u) => u.mfa && !u.guest && !isAdmin(d, u.id));
  const cols = [{ label: 'Name', wide: true }, { label: 'Username' }, { label: 'Licences' }, { label: 'Sign-in' }];
  if (hasMfa) cols.push({ label: 'MFA methods' });
  if (hasSignIn) cols.push({ label: 'Last sign-in' });
  cols.push({ label: 'Password changed' }, { label: 'Created' });
  const rows = d.users.map((u) => {
    const r = [
      cell(`${esc(u.name)}${u.guest ? ' ' + tag('Guest') : ''}${u.synced ? ' ' + tag('Synced') : ''}${u.jobTitle ? `<span class="sub">${esc(u.jobTitle)}</span>` : ''}`, u.name.toLowerCase()),
      text(u.upn),
      cell(u.licences.length ? esc(u.licences.join(', ')) : '<span class="dim">None</span>', u.licences.join(',').toLowerCase() || '~'),
      cell(u.enabled ? 'Allowed' : tag('Blocked', 'bad'), Number(u.enabled)),
    ];
    if (hasMfa) r.push(mfaCell(u));
    if (hasSignIn) {
      const stale = u.lastSignIn !== undefined && u.enabled && (!u.lastSignIn || now - u.lastSignIn > 90 * DAY);
      r.push(cell(u.lastSignIn ? `<span class="nw${stale ? ' warn-t' : ''}">${esc(date(u.lastSignIn))}</span>` : '<span class="dim">Never</span>', u.lastSignIn || 0));
    }
    r.push(maybeWhen(u.passwordChanged), maybeWhen(u.created));
    return r;
  });
  const n = (fn) => d.users.filter(fn).length;
  return `${note(d, 'users', 'signins', 'mfa')}
    <p class="lead">${plural(n((u) => !u.guest), 'member')}, ${plural(n((u) => u.guest), 'guest')}. ${num(n((u) => u.licences.length))} licensed, ${num(n((u) => !u.licences.length && !u.guest))} unlicensed, ${num(n((u) => !u.enabled))} blocked.</p>
    ${table('users', cols, rows, { empty: 'No users found.' })}`;
}

function isAdmin(d, id) {
  return d.roles.some((r) => r.members.some((m) => m.id === id));
}

function groups(d) {
  const counts = {};
  for (const g of d.groups) counts[g.type] = (counts[g.type] || 0) + 1;
  return `${note(d, 'groups')}
    <p class="lead">${Object.entries(counts).map(([k, v]) => `${num(v)} ${esc(k)}`).join(', ') || 'No groups.'}</p>
    ${table(
      'groups',
      [{ label: 'Name', wide: true }, { label: 'Type' }, { label: 'Email' }, { label: 'Members', num: true }, { label: 'Created' }],
      d.groups.map((g) => [
        cell(`${esc(g.name)}${g.dynamic ? ' ' + tag('Dynamic') : ''}${g.synced ? ' ' + tag('Synced') : ''}`, g.name.toLowerCase()),
        text(g.type),
        text(g.mail),
        cell(g.members == null ? '' : num(g.members), g.members ?? -1),
        maybeWhen(g.created),
      ]),
      { empty: 'No groups found.' }
    )}`;
}

function licences(d) {
  return `${note(d, 'licences', 'renewals')}${licenceTable(d.licences, 'lic', true, d.generatedAt)}
    <p class="lead small">Renews or ends: the date each licence's subscriptions in use renew (or end, for a trial or one set not to renew), with how many seats renew that day. Every subscription, including ones that ended, is listed below. Who pays and auto-renew are on the Billing tab.</p>
    ${subscriptionTable(d)}`;
}

// The Billing tab: who's billed, the card, and each active subscription with auto-renew.
function billing(d) {
  if (!d.billing && !d.notes.billing) return '<p class="note">Billing wasn\'t read for this report: it was made before TenantHop read billing (2.3.0). Run a new report to see it.</p>';
  return billingPart(d, false);
}

const cardLine = (c) => {
  const name = [c.brand || (/card/i.test(c.kind) ? 'Card' : c.kind || 'Payment method'), c.last4 ? `ending ${c.last4}` : ''].filter(Boolean).join(' ');
  return `${esc(name)}${c.expires ? ` <span class="dim">expires ${esc(c.expires)}</span>` : ''}${c.holder ? ` <span class="dim">${esc(c.holder)}</span>` : ''}`;
};

// Who's billed, how they pay and whether each subscription renews by itself.
const ACTIVE_BILLING = (x) => !/^(deleted|cancelled|canceled|expired|disabled|suspended|failed)$/i.test(x.status || '');

// When billing was read, its list of active subscriptions replaces the one from the directory.
const billingHasSubs = (d) => !!(d.billing && !d.billing.why && (d.billing.subs || []).some(ACTIVE_BILLING));

function billingPart(d, heading = true) {
  const b = d.billing;
  const h = heading ? '<h3 class="subhead">Billing</h3>' : '';
  if (!b) return d.notes.billing ? `${h}${note(d, 'billing')}` : '';
  const now = d.generatedAt || Date.now();
  const profiles = b.profiles || [];
  const accounts = (b.accounts || []).filter((a) => /MicrosoftCustomerAgreement/i.test(a.agreement));
  const subs = (b.subs || []).filter(ACTIVE_BILLING).sort((x, y) => (x.termEnd || Infinity) - (y.termEnd || Infinity));
  const cardsOf = (p) => (p && p.cards.length ? p.cards.map(cardLine).join('<br>') : `<span class="dim">${esc((p && p.cardsWhy) || 'No card saved (pays by invoice or bank transfer)')}</span>`);
  const profileOf = (x) => profiles.find((p) => p.id && p.id === x.profileId) || profiles.find((p) => p.name === x.profile) || (profiles.length === 1 ? profiles[0] : null);
  const renew = (x) => (x.autoRenew === true ? 'On' : x.autoRenew === false ? tag('Off: ends on this date', 'warn') : '<span class="dim">Not given</span>');
  // One account and one billing profile (the usual case): its details once, above the list.
  const one = profiles.length <= 1 ? profiles[0] : null;
  const head = one
    ? facts([
        ['Billing account', esc((accounts[0] && (accounts[0].name || accounts[0].soldTo)) || one.name)],
        ['Billed to', `${esc(one.billTo || '')}${one.email ? ` <span class="dim">${esc(one.email)}</span>` : ''}`],
        ['Pays with', cardsOf(one)],
      ])
    : accounts.length
      ? facts([['Billing account', esc(accounts.map((a) => a.name || a.soldTo).join(', '))]])
      : '';
  const many = !one && profiles.length > 1;
  return `${h}
    ${b.why ? `<p class="note">${esc(b.why)}</p>` : ''}
    ${head}
    ${subs.length
      ? table(
          'billsubs',
          [{ label: 'Subscription', wide: true }, { label: 'Seats', num: true }, { label: 'Renews or ends' }, { label: 'Auto-renew' }, ...(many ? [{ label: 'Billed to' }, { label: 'Pays with' }] : [])],
          subs.map((x) => {
            const p = many ? profileOf(x) : null;
            return [
              cell(esc(x.name), x.name.toLowerCase()),
              cell(x.seats == null ? '' : num(x.seats), x.seats || 0),
              cell(x.termEnd ? `<span class="nw${x.termEnd - now <= 30 * DAY ? ' warn-t' : ''}">${esc(date(x.termEnd))}</span>` : '<span class="dim">Not given</span>', x.termEnd || 0),
              cell(renew(x), x.autoRenew === false ? 'a' : x.autoRenew ? 'b' : 'c'),
              ...(many ? [cell(esc((p && (p.billTo || p.name)) || x.profile || ''), ((p && p.billTo) || x.profile || '').toLowerCase()), cell(cardsOf(p), p ? p.cards.map((c) => c.last4).join(',') : '')] : []),
            ];
          }),
          { filter: subs.length > 8 }
        )
      : !b.why
        ? '<p class="note">No active subscriptions on this billing account.</p>'
        : ''}`;
}

// Every subscription behind each licence. Buying a seat often makes a new subscription with its
// own 12-month term, so one licence can renew on several dates.
function subscriptionTable(d) {
  const now = d.generatedAt || Date.now();
  const rows = [];
  for (const l of d.licences || []) {
    if (l.free && !l.trial) continue;
    for (const x of l.subs || []) rows.push({ l, x });
  }
  if (!rows.length) return '';
  const many = (d.licences || []).filter((l) => (l.subs || []).filter((x) => !x.ended).length > 1).length;
  const state = (x) => {
    if (x.ended) return `<span class="mute" title="Microsoft says: ${esc(x.status)}. Not renewed or cancelled; Microsoft deletes it in time.">Ended</span>`;
    if (/warning/i.test(x.status)) return tag('Not renewed, still working for now', 'warn');
    if (x.trial) return tag('Trial');
    return '<span class="mute">Active</span>';
  };
  return `<h3 class="subhead">Subscriptions and their dates</h3>
    ${many ? `<p class="lead small">${many} licence${many === 1 ? ' is' : 's are'} split over several subscriptions, each renewing on its own date. Adding seats to one subscription (Billing, Your products, the licence, Buy licenses), not buying the licence again, keeps them renewing together.</p>` : ''}
    ${table(
      'subs',
      [{ label: 'Licence', wide: true }, { label: 'Seats', num: true }, { label: 'Bought' }, { label: 'Renews or ends' }, { label: 'Status' }],
      rows.map(({ l, x }) => [
        cell(esc(l.name), `${l.name.toLowerCase()}|${x.ended ? 1 : 0}|${x.next || 0}`),
        cell(num(x.seats), x.seats),
        cell(x.created ? esc(date(x.created)) : '<span class="dim">Not given</span>', x.created || 0),
        cell(x.next ? `<span class="nw${!x.ended && x.next - now <= 30 * DAY ? ' warn-t' : ''}">${esc(date(x.next))}</span>` : '<span class="dim">Not given</span>', x.next || 0),
        cell(state(x), x.ended ? 'b' : 'a'),
      ]),
      { filter: rows.length > 8 }
    )}`;
}

// Microsoft rates the effect on users as Low, Moderate or High for some actions and "Unknown"
// for many. Its written description is shown either way, so the column is never just "Unknown".
function impactCell(a) {
  const rated = a.impact && !/^unknown$/i.test(a.impact) ? a.impact : '';
  const words = a.impactText || '';
  if (!rated && !words) return cell('<span class="dim">Not described by Microsoft</span>', 'zz');
  return cell(`${rated ? `<b class="rating">${esc(rated)}</b>` : ''}${words ? `<span class="${rated ? 'sub' : ''} pre">${esc(words)}</span>` : ''}`, `${rated || 'z'}${words}`.toLowerCase());
}

function secureScore(d) {
  const s = d.secureScore;
  if (!s) return d.notes.secureScore ? `<section><h2>Secure Score</h2>${note(d, 'secureScore')}</section>` : '';
  const pct = s.max ? Math.round((s.current / s.max) * 100) : 0;
  // Points with up to 2 decimals, as the Defender portal shows them (41.25, not 41).
  const pts = (n) => num(Math.round(n * 100) / 100);
  return `<section><h2>Microsoft Secure Score</h2>
    <div class="score"><b>${pct}%</b><span>${pts(s.current)} of ${pts(s.max)} points${s.average != null ? `. Average for all organisations: ${pts(s.average)} points` : ''}${s.at ? `. Microsoft worked this out on ${esc(date(s.at))}; it updates once a day, so changes made today show tomorrow` : ''}.</span>
    <span class="bar big"><i style="width:${pct}%"></i></span></div>${scoreChart(s.history)}
    ${
      s.actions.length
        ? `<h3>Biggest improvements available</h3>${table(
            'ss',
            [{ label: 'Action', wide: true }, { label: 'Area' }, { label: 'Points', num: true }, { label: 'Effect on users', wide: true }],
            s.actions.map((a) => [
              cell(
                `${esc(a.title)}${a.steps ? `<details class="steps"><summary>How to do it</summary><div class="pre">${esc(a.steps)}</div></details>` : ''}`,
                a.title.toLowerCase()
              ),
              cell(`<span class="nw">${esc(a.category || '')}</span>`, String(a.category || '').toLowerCase()),
              cell(`+${num(Math.round(a.gain))}`, a.gain),
              impactCell(a),
            ]),
            { filter: false }
          )}<p class="lead small">Effect on users and the steps are Microsoft's own descriptions. Secure Score in the Microsoft Defender portal has the full details.</p>`
        : ''
    }</section>`;
}

// The same checks as the Overview page in TenantHop, so the report shows them too.
function baselineSection(d) {
  const list = baseline(d);
  const WORD = { ok: ['Fine', 'good'], warn: ['Could be better', 'warn'], bad: ['Needs fixing', 'bad'], unknown: ['Not known', ''] };
  const order = { bad: 0, warn: 1, unknown: 2, ok: 3 };
  const sorted = [...list].sort((a, b) => order[a.status] - order[b.status]);
  // Fix buttons open the PowerShell job in TenantHop (hidden in a saved copy, where they can't work).
  const fix = (b) =>
    b.fix && (b.status === 'bad' || b.status === 'warn')
      ? ` <a class="fixlink" href="fix?task=${encodeURIComponent(b.fix.task)}&amp;v=${encodeURIComponent(JSON.stringify(b.fix.values || {}))}">Fix with PowerShell…</a>`
      : '';
  return `<section><h2>Security baseline</h2><p class="lead small">The same checks TenantHop compares across tenants on its Overview page.</p>${table(
    'base',
    [{ label: 'Check' }, { label: 'Result' }, { label: 'Details', wide: true }],
    sorted.map((b) => [text(b.label), cell(tag(WORD[b.status][0], WORD[b.status][1]), order[b.status]), cell(`${esc(b.detail || '')}${fix(b)}`, b.detail || '')]),
    { filter: false }
  )}</section>`;
}

// Secure Score over the last 90 days, as a small line chart (inline SVG, no scripts).
function scoreChart(history = []) {
  const pts = (history || []).filter((p) => Number.isFinite(p.pct) && p.at);
  if (pts.length < 2) return '';
  const W = 640;
  const H = 120;
  const pad = { l: 40, r: 10, t: 8, b: 22 };
  const t0 = pts[0].at;
  const t1 = pts[pts.length - 1].at;
  const lo = Math.max(0, Math.floor(Math.min(...pts.map((p) => p.pct)) / 10) * 10 - 10);
  const hi = Math.min(100, Math.ceil(Math.max(...pts.map((p) => p.pct)) / 10) * 10 + 10);
  const x = (at) => pad.l + ((at - t0) / Math.max(1, t1 - t0)) * (W - pad.l - pad.r);
  const y = (pct) => pad.t + (1 - (pct - lo) / Math.max(1, hi - lo)) * (H - pad.t - pad.b);
  const line = pts.map((p) => `${x(p.at).toFixed(1)},${y(p.pct).toFixed(1)}`).join(' ');
  const first = pts[0];
  const last = pts[pts.length - 1];
  const change = Math.round((last.pct - first.pct) * 10) / 10;
  const days = Math.round((t1 - t0) / DAY);
  return `<figure class="score-chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Secure Score from ${esc(date(t0))} to ${esc(date(t1))}: ${first.pct}% to ${last.pct}%">
      <line x1="${pad.l}" x2="${W - pad.r}" y1="${y(hi)}" y2="${y(hi)}" class="grid" /><line x1="${pad.l}" x2="${W - pad.r}" y1="${y(lo)}" y2="${y(lo)}" class="grid" />
      <text x="${pad.l - 6}" y="${y(hi) + 4}" text-anchor="end">${hi}%</text><text x="${pad.l - 6}" y="${y(lo) + 4}" text-anchor="end">${lo}%</text>
      <polyline points="${line}" class="line" />
      <circle cx="${x(last.at).toFixed(1)}" cy="${y(last.pct).toFixed(1)}" r="3" class="dot" />
      <text x="${pad.l}" y="${H - 5}">${esc(date(t0))}</text><text x="${W - pad.r}" y="${H - 5}" text-anchor="end">${esc(date(t1))}</text>
    </svg><figcaption>Over ${days} days: ${change > 0 ? `up ${change} points` : change < 0 ? `down ${-change} points` : 'no change'} (percentage of the maximum).</figcaption></figure>`;
}

function mailboxes(d) {
  if (d.notes.exchange) return note(d, 'exchange');
  if (d.notes.mailboxes) return note(d, 'mailboxes');
  // Older protocols that are switched on for the mailbox.
  const older = (p) => {
    if (!p) return cell('', '');
    const on = [p.pop && 'POP', p.imap && 'IMAP', p.smtpAuth && 'SMTP AUTH'].filter(Boolean);
    return cell(on.length ? esc(on.join(', ')) : '<span class="dim">None</span>', on.join());
  };
  const settings = (m) => {
    const p = m.protocols || {};
    const list = [
      m.archive && 'Archive on',
      m.litigationHold && 'Litigation hold',
      m.hidden && 'Hidden from address book',
      p.outlook === false && 'Outlook blocked',
      p.web === false && 'Outlook on the web blocked',
      p.mobile === false && 'Phone mail apps blocked',
    ].filter(Boolean);
    return cell(list.map((x) => tag(x)).join(' '), list.join());
  };
  const sizeCell = (m) => {
    if (m.size == null) return cell('', -1);
    const q = /GB/.test(m.quota) ? parseFloat(m.quota) * 1024 ** 3 : 0;
    return cell(`${esc(size(m.size))}${q ? bar(m.size, q) : ''}`, m.size);
  };
  const section = (type, title, extra = []) => {
    const list = d.mailboxes.filter((m) => m.type === type);
    if (!list.length) return '';
    const cols = [
      { label: 'Name', wide: true },
      { label: 'Address' },
      { label: 'Size', num: true },
      { label: 'Items', num: true },
      { label: 'Last used' },
      ...extra.map((e) => ({ label: e.label })),
      { label: 'Forwards to' },
      { label: 'Older protocols on' },
      { label: 'Settings' },
    ];
    return `<section><h2>${esc(title)} <span class="dim">${list.length}</span></h2>${table(
      `mb-${type}`,
      cols,
      list.map((m) => [
        cell(`${esc(m.name)}${m.aliases.length ? `<span class="sub">${esc(m.aliases.slice(0, 3).join(', '))}${m.aliases.length > 3 ? ` +${m.aliases.length - 3}` : ''}</span>` : ''}`, m.name.toLowerCase()),
        text(m.address),
        sizeCell(m),
        cell(num(m.items), m.items ?? -1),
        maybeWhen(m.lastLogon),
        ...extra.map((e) => e.cell(m)),
        cell(m.forwardTo ? `<span class="warn-t">${esc(m.forwardTo)}</span>${m.keepCopy ? '<span class="sub">keeps a copy</span>' : '<span class="sub">no copy kept</span>'}` : '', m.forwardTo),
        older(m.protocols),
        settings(m),
      ])
    )}</section>`;
  };
  const key = `<details class="key"><summary>What the columns mean</summary><dl>
    <div><dt>Size</dt><dd>How much the mailbox holds. The bar shows how full it is compared with its limit.</dd></div>
    <div><dt>Last used</dt><dd>The last time someone opened or used the mailbox.</dd></div>
    <div><dt>Forwards to</dt><dd>Mail sent to this mailbox is passed on to this address, set by an admin or in Outlook.</dd></div>
    <div><dt>Older protocols on</dt><dd><b>POP</b> and <b>IMAP</b> are older ways for mail apps (not Outlook) to download mail. Microsoft turns them on for every mailbox by default, so seeing them here is normal. They still need a proper sign-in, but turning them off for mailboxes that don't use them leaves fewer ways in. <b>SMTP AUTH</b> lets a device or program, such as a scanner or a website, send mail as this mailbox with its password. Only mailboxes that send from those need it.<br>To change them: Exchange admin centre, Recipients, Mailboxes, open the mailbox, then <i>Manage email apps settings</i>.</dd></div>
    <div><dt>Settings</dt><dd><b>Archive on</b>: the mailbox has an online archive. <b>Litigation hold</b>: nothing can be permanently deleted from it. <b>Hidden from address book</b>: people can't find it in Outlook's address book. <b>… blocked</b>: that way of opening the mailbox is switched off.</dd></div>
  </dl></details>`;
  return `${note(d, 'mailboxSizes', 'protocols', 'permissions')}${key}
    ${section('User', 'User mailboxes')}
    ${section('Shared', 'Shared mailboxes', [{ label: 'Full access', cell: (m) => cell(m.fullAccess ? esc(m.fullAccess.join(', ')) || '<span class="dim">Nobody</span>' : '', (m.fullAccess || []).join()) }])}
    ${section('Room', 'Room mailboxes')}
    ${section('Equipment', 'Equipment mailboxes')}
    ${section('Scheduling', 'Scheduling mailboxes')}`;
}

function contacts(d) {
  if (d.notes.exchange) return note(d, 'exchange');
  return `${note(d, 'contacts')}
    <section><h2>Contacts <span class="dim">${d.contacts.length}</span></h2>${table('contacts', [{ label: 'Name', wide: true }, { label: 'Email' }, { label: '' }], d.contacts.map((c) => [text(c.name), text(c.address), cell(c.hidden ? tag('Hidden') : '', Number(c.hidden))]), { empty: 'No contacts.' })}</section>
    <section><h2>Mail users <span class="dim">${d.mailUsers.length}</span></h2>${table('mailusers', [{ label: 'Name', wide: true }, { label: 'Email' }, { label: 'Username' }], d.mailUsers.map((c) => [text(c.name), text(c.address), text(c.upn)]), { empty: 'No mail users.' })}</section>`;
}

function devices(d, now) {
  const stale = (ms) => ms && now - ms > 90 * DAY;
  return `${note(d, 'devices')}
    <section><h2>Devices in Entra ID <span class="dim">${d.devices.length}</span></h2>${table(
      'dev',
      [{ label: 'Name', wide: true }, { label: 'System' }, { label: 'Joined' }, { label: 'Compliant' }, { label: 'Last seen' }, { label: 'Registered' }],
      d.devices.map((x) => [
        cell(`${esc(x.name)}${x.enabled ? '' : ' ' + tag('Disabled')}`, x.name.toLowerCase()),
        cell(`${esc(x.os)} <span class="dim">${esc(x.osVersion)}</span>`, `${x.os} ${x.osVersion}`.toLowerCase()),
        text(x.join),
        cell(x.compliant == null ? '' : x.compliant ? 'Yes' : tag('No', 'warn'), x.compliant == null ? '' : Number(x.compliant)),
        cell(x.lastSeen ? `<span class="${stale(x.lastSeen) ? 'warn-t' : ''}">${esc(date(x.lastSeen))}</span>` : '', x.lastSeen || 0),
        maybeWhen(x.registered),
      ]),
      { empty: 'No devices.' }
    )}</section>
    <section><h2>Managed by Intune <span class="dim">${d.managedDevices.length}</span></h2>${note(d, 'intune')}${
      d.notes.intune
        ? ''
        : table(
            'intune',
            [{ label: 'Name', wide: true }, { label: 'User' }, { label: 'System' }, { label: 'Model' }, { label: 'Serial' }, { label: 'Compliance' }, { label: 'Last check-in' }],
            d.managedDevices.map((x) => [
              text(x.name),
              text(x.user),
              cell(`${esc(x.os)} <span class="dim">${esc(x.osVersion)}</span>`, x.os.toLowerCase()),
              text(x.model),
              cell(`<span class="mono">${esc(x.serial)}</span>`, x.serial),
              cell(x.compliance === 'compliant' ? 'Compliant' : x.compliance ? tag(x.compliance.replace(/([A-Z])/g, ' $1').toLowerCase().replace(/^./, (c) => c.toUpperCase()), x.compliance === 'noncompliant' ? 'bad' : 'warn') : '', x.compliance),
              cell(x.lastSync ? `<span class="${stale(x.lastSync) ? 'warn-t' : ''}">${esc(date(x.lastSync))}</span>` : '', x.lastSync || 0),
            ]),
            { empty: 'No devices are managed by Intune.' }
          )
    }</section>
    ${
      d.notes.exchange
        ? ''
        : `<section><h2>Phones and tablets using mail <span class="dim">${d.mobileDevices.length}</span></h2>${note(d, 'mobile')}${table(
            'mobile',
            [{ label: 'User', wide: true }, { label: 'Device' }, { label: 'System' }, { label: 'App' }, { label: 'Access' }, { label: 'First synced' }],
            d.mobileDevices.map((x) => [text(x.user), cell(`${esc(x.name)}${x.model && x.model !== x.name ? `<span class="sub">${esc(x.model)}</span>` : ''}`, x.name.toLowerCase()), text(x.os), text(x.app), cell(x.access === 'Allowed' ? 'Allowed' : tag(x.access || 'Unknown', 'warn'), x.access), maybeWhen(x.firstSync)]),
            { empty: 'No phones or tablets.' }
          )}</section>`
    }`;
}

// One domain's DNS check: a numbered list of what to change, then the records as they are now.
function mailCheckCard(m) {
  const STATUS = { OK: ['All good', 'good'], WARN: ['Changes recommended', 'warn'], FIX: ['Must fix', 'bad'], ERROR: ["Couldn't check", 'warn'] };
  const LEVEL = { fix: ['Must fix', 'bad'], recommended: ['Recommended', 'warn'], note: ['Note', ''] };
  const [label, kind] = STATUS[m.status] || [m.status, ''];
  if (m.status === 'ERROR') return `<div class="mc"><h3>${esc(m.domain)} ${tag(label, kind)}</h3><p class="note">${esc(m.error)}</p></div>`;
  const name = (h) => (h === '@' ? m.domain : `${h}.${m.domain}`);
  const where = (c) => {
    const what = `<b>${esc(c.type)}</b> record <span class="mono">${esc(name(c.host))}</span>`;
    return c.action === 'ADD' ? `Add a ${what} with this value:` : c.action === 'REPLACE' ? `Change the ${what} to:` : `Edit the ${what}, starting from:`;
  };
  const actions = m.actions || [];
  const fix = actions.filter((a) => a.level === 'fix').length;
  const rec = actions.filter((a) => a.level === 'recommended').length;
  const summaryLine =
    !fix && !rec
      ? 'Nothing to change: SPF, DKIM and DMARC are all in place.'
      : `${[fix && `${fix} ${fix === 1 ? 'thing' : 'things'} must be fixed`, rec && `${rec} ${rec === 1 ? 'change is' : 'changes are'} recommended`].filter(Boolean).join(' and ')}. Do them in this order:`;
  const list = actions
    .map((a, i) => {
      const [lv, lk] = LEVEL[a.level];
      return `<li class="act ${a.level}"><div class="act-h"><span class="act-n">${i + 1}</span>${tag(lv, lk)}</div><div>
        <p class="prob">${esc(a.problem)}</p>
        ${a.change ? `<p class="where">${where(a.change)}</p><div class="val mono sel">${esc(a.change.value)}</div>` : ''}
        ${a.how ? `<p class="how">${esc(a.how)}</p>` : ''}</div></li>`;
    })
    .join('');
  const spf = m.spf || {};
  const dm = m.dmarc || {};
  const dk = m.dkim || {};
  const dkimText = (sel) => {
    const have = dk[sel];
    const want = dk.expected && dk.expected[sel];
    if (!have) return '<span class="bad-t">Missing</span>';
    if (want && have !== want) return `<span class="bad-t">Wrong:</span> <span class="mono">${esc(have)}</span>`;
    return `<span class="mono">${esc(have)}</span>`;
  };
  const rows = [
    ['MX', m.mx.hosts.length ? `${esc(m.mx.hosts.join(', '))}${m.mx.microsoft ? ' <span class="dim">(Microsoft 365)</span>' : ''}` : '<span class="dim">None</span>'],
    ['SPF', spf.record ? `<span class="mono pre">${esc(spf.record)}</span><span class="sub">${spf.lookups > 10 ? `${spf.lookups} DNS lookups, over the limit of 10` : `${spf.lookups} of the 10 DNS lookups allowed`}${spf.breakdown && spf.breakdown.length ? `: ${esc(spf.breakdown.map((b) => `${b.term} ${b.lookups}`).join(', '))}` : ''}</span>` : '<span class="bad-t">Missing</span>'],
    ['DMARC', dm.record ? `<span class="mono pre">${esc(dm.record)}</span>` : '<span class="bad-t">Missing</span>'],
    ['DKIM selector1', dkimText('selector1')],
    ['DKIM selector2', dkimText('selector2')],
  ];
  if (dk.enabled != null) rows.push(['DKIM signing', dk.enabled ? 'On in Microsoft 365' : '<span class="bad-t">Off in Microsoft 365</span>']);
  return `<div class="mc"><h3>${esc(m.domain)} ${tag(label, kind)}</h3><p>${summaryLine}</p>
    ${list ? `<ol class="acts">${list}</ol>` : ''}
    <details class="cur"${m.status === 'OK' ? ' open' : ''}><summary>Current records</summary>${facts(rows)}</details></div>`;
}

function mailChecks(d) {
  if (!d.mailChecks || !d.mailChecks.length) return note(d, 'mailChecks');
  return `<section id="mailchecks"><h2>Mail domain checks <span class="dim">${d.mailChecks.length}</span></h2>
    <p class="lead small">From public DNS when the report was made: MX, SPF (with the 10-lookup limit), DMARC and the two Microsoft 365 DKIM records${d.dkim.length ? ', compared with the DKIM values Exchange expects' : ''}.</p>
    ${note(d, 'mailChecks')}${d.mailChecks.map(mailCheckCard).join('')}</section>`;
}

function mail(d) {
  if (d.notes.exchange) return mailChecks(d) + note(d, 'exchange');
  const s = d.mailSettings || {};
  const onOff = (v, good) => (v == null ? '' : v === good ? (v ? 'On' : 'Off') : tag(v ? 'On' : 'Off', 'warn'));
  return `${mailChecks(d)}${note(d, 'mailSettings', 'mailflow', 'dkim')}
    <section><h2>Settings</h2>${facts([
      ['Modern authentication', onOff(s.modernAuth, true)],
      ['SMTP AUTH (organisation)', s.smtpAuthOff == null ? '' : s.smtpAuthOff ? 'Off' : tag('Allowed', 'warn')],
      ['Mailbox auditing', onOff(s.auditOn, true)],
    ])}</section>
    <section><h2>DKIM signing</h2>${table('dkim', [{ label: 'Domain', wide: true }, { label: 'Signing' }, { label: 'Status' }], d.dkim.map((x) => [text(x.domain), cell(x.on ? tag('On', 'good') : tag('Off', 'warn'), Number(x.on)), text(x.status)]), { filter: false, empty: 'No DKIM settings found.' })}</section>
    <section><h2>Mail flow rules <span class="dim">${d.transportRules.length}</span></h2>${table(
      'rules',
      [{ label: 'Order', num: true, tight: true }, { label: 'Rule', wide: true }, { label: 'State' }, { label: 'Changed' }],
      d.transportRules.map((r) => [cell(num(r.priority + 1), r.priority), cell(`${esc(r.name)}${r.description ? `<span class="sub pre">${esc(r.description)}</span>` : ''}`, r.name.toLowerCase()), cell(r.on ? (r.mode && r.mode !== 'Enforce' ? tag('Testing', 'warn') : 'On') : tag('Off'), Number(r.on)), maybeWhen(r.changed)]),
      { empty: 'No mail flow rules.' }
    )}</section>
    <section><h2>Connectors</h2>${table(
      'conn',
      [{ label: 'Name', wide: true }, { label: 'Direction' }, { label: 'State' }, { label: 'Type' }, { label: 'Domains or addresses' }, { label: 'Through' }],
      [
        ...d.inboundConnectors.map((c) => [text(c.name), text('Incoming'), cell(c.on ? 'On' : tag('Off'), Number(c.on)), text(c.type), text(c.from), text('')]),
        ...d.outboundConnectors.map((c) => [text(c.name), text('Outgoing'), cell(c.on ? 'On' : tag('Off'), Number(c.on)), text(c.type), text(c.to), text(c.via)]),
      ],
      { filter: false, empty: 'No connectors.' }
    )}</section>`;
}

function recent(d) {
  if (d.notes.exchange) return note(d, 'exchange');
  const statusTag = (s) => (/Delivered|Expanded/i.test(s) ? esc(s) : /Failed|Quarantined|FilteredAsSpam/i.test(s) ? tag(s, 'bad') : tag(s, 'warn'));
  return `${note(d, 'recentMail')}<p class="lead">Messages sent and received in the 24 hours before the report was made.</p>${table(
    'mail',
    [{ label: 'Time' }, { label: 'From' }, { label: 'To' }, { label: 'Subject', wide: true }, { label: 'Status' }, { label: 'Size', num: true }],
    d.recentMail.map((m) => [when(m.when, true), text(m.from), text(m.to), text(m.subject), cell(statusTag(m.status), m.status), cell(esc(size(m.size)), m.size || 0)]),
    { empty: 'No mail in the last 24 hours.' }
  )}`;
}

// ------------------------------------------------------------------ page

const CSS = `
:root{--bg:#eceeef;--panel:#f8f9f9;--line:#d3d7da;--text:#23282d;--mute:#555c63;--dim:#656c73;--acc:#59626b;--good:#3f6b55;--warn:#6b592c;--bad:#a4473f;--tag:#e1e4e6;color-scheme:light}
@media (prefers-color-scheme:dark){:root{--bg:#0e1012;--panel:#131619;--line:#21262b;--text:#c3c9cf;--mute:#939ca5;--dim:#808992;--acc:#8d99a6;--good:#6e9c84;--warn:#a8925f;--bad:#c0675e;--tag:#1a1e22;color-scheme:dark}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:14px/1.5 "Segoe UI",Roboto,system-ui,-apple-system,sans-serif}
header{display:flex;align-items:flex-end;gap:24px;padding:20px 28px 0;flex-wrap:wrap}
header h1{margin:0;font-size:20px;font-weight:600;letter-spacing:-.01em}
header .meta{color:var(--mute);font-size:13px;margin-left:auto;text-align:right}
nav{display:flex;gap:2px;padding:14px 28px 0;border-bottom:1px solid var(--line);overflow-x:auto;position:sticky;top:0;background:var(--bg);z-index:2}
nav a{padding:8px 12px;color:var(--mute);text-decoration:none;border-bottom:2px solid transparent;white-space:nowrap}
nav a:hover{color:var(--text)}
nav a.on{color:var(--text);border-bottom-color:var(--acc)}
main{padding:20px 28px 48px}
.tab{display:none}.tab.on{display:block}
section{margin:0 0 28px}
h2{font-size:15px;font-weight:600;margin:0 0 10px}
h2 .dim{font-weight:400}
.dim{color:var(--dim)}.mono{font-family:Consolas,"Roboto Mono",monospace;font-size:13px}
.lead{color:var(--mute);margin:0 0 12px}
.mute{color:var(--mute)}
.fixlink{display:none;margin-left:8px;padding:1px 8px;border:1px solid var(--line);border-radius:4px;color:inherit;text-decoration:none;font-size:13px;white-space:nowrap}
.fixlink:hover{border-color:var(--text)}
@media print{.fixlink{display:none !important}}
.note{margin:0 0 12px;padding:8px 12px;border-left:3px solid var(--warn);background:var(--panel);color:var(--mute)}
.empty{color:var(--dim)}
.figures{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:1px;background:var(--line);border:1px solid var(--line);margin:0 0 28px}
.fig{background:var(--panel);padding:12px 14px;color:inherit;text-decoration:none;display:flex;flex-direction:column}
.fig:hover{background:var(--bg)}
.fig b{font-size:22px;font-weight:500;line-height:1.1}
.fig span{color:var(--mute);margin-top:2px}
.fig em{font-style:normal;color:var(--dim);font-size:13px}
.cols{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,1fr);gap:32px}
@media (max-width:900px){.cols{grid-template-columns:1fr}}
.checks{list-style:none;margin:0;padding:0}
.checks li{padding:7px 0 7px 14px;border-bottom:1px solid var(--line);position:relative}
.checks li::before{content:"";position:absolute;left:0;top:13px;width:6px;height:6px;border-radius:50%;background:var(--dim)}
.checks li.bad::before{background:var(--bad)}.checks li.warn::before{background:var(--warn)}
.checks a{color:inherit;text-decoration:none}.checks a:hover{text-decoration:underline}
.facts{margin:0}
.facts{margin:0 0 14px}
.facts div{display:grid;grid-template-columns:190px 1fr;gap:12px;padding:6px 0;border-bottom:1px solid var(--line)}
.facts dt{color:var(--mute)}.facts dd{margin:0;overflow-wrap:anywhere}
#missing{scroll-margin-top:60px}
.tools{display:flex;align-items:center;gap:10px;margin:0 0 8px}
.tools input{background:var(--panel);border:1px solid var(--line);color:var(--text);padding:5px 8px;width:260px;font:inherit;border-radius:3px}
.tools input:focus{outline:2px solid var(--acc);outline-offset:-1px}
.count{color:var(--dim)}
.tw{overflow-x:auto;border:1px solid var(--line);background:var(--panel)}
table{border-collapse:collapse;width:100%}
th{position:sticky;top:0;background:var(--panel);text-align:left;font-weight:500;border-bottom:1px solid var(--line);padding:0;white-space:nowrap}
th button{all:unset;cursor:pointer;display:block;width:100%;box-sizing:border-box;padding:7px 10px;color:var(--mute)}
th button:hover,th.asc button,th.desc button{color:var(--text)}
th.asc button::after{content:" ▲";font-size:10px}th.desc button::after{content:" ▼";font-size:10px}
th button:focus-visible{outline:2px solid var(--acc)}
td{padding:6px 10px;border-bottom:1px solid var(--line);vertical-align:top;overflow-wrap:anywhere}
tr:last-child td{border-bottom:0}
th.wide{min-width:200px}th.tight{width:1%}
.num{text-align:right;font-variant-numeric:tabular-nums}th.num button{text-align:right}
.sub{display:block;color:var(--dim);font-size:13px}.sub.pre{white-space:pre-line;max-width:640px}
.tag{display:inline-block;padding:0 6px;border-radius:3px;background:var(--tag);color:var(--mute);font-size:12.5px;line-height:18px;white-space:nowrap}
.tag.good{color:var(--good)}.tag.warn{color:var(--warn)}.tag.bad{color:var(--bad)}
.warn-t{color:var(--warn)}.nw{white-space:nowrap}
.lead.small{font-size:13px;margin-top:8px}
.pre{white-space:pre-line}
.mc{border:1px solid var(--line);background:var(--panel);padding:12px 16px 14px;margin:0 0 14px}
.mc h3{margin:0 0 8px;color:var(--text);font-size:15px}
.mc h4{font-size:13px;font-weight:500;color:var(--mute);margin:14px 0 6px}
.mc .checks{margin:10px 0 0}
.mc .tw{background:var(--bg)}
.bad-t{color:var(--bad)}
.acts{list-style:none;margin:0;padding:0}
.act{display:grid;grid-template-columns:120px minmax(0,1fr);gap:12px;padding:10px 0;border-top:1px solid var(--line)}
.act-h{display:flex;align-items:center;gap:8px;align-self:start}
.act-n{width:20px;height:20px;border-radius:50%;background:var(--tag);display:inline-flex;align-items:center;justify-content:center;font-size:12.5px;color:var(--mute)}
.act.fix .act-n{color:var(--bad)}
.prob{margin:0 0 6px;font-weight:500}.act.note .prob{font-weight:400}
.where{margin:6px 0 4px}
.val{background:var(--bg);border:1px solid var(--line);padding:6px 8px;overflow-wrap:anywhere;white-space:pre-wrap}
.how{margin:6px 0 0;color:var(--mute)}
.cur{margin-top:10px;border-top:1px solid var(--line);padding-top:8px}.cur summary{cursor:pointer;color:var(--mute);margin-bottom:6px}
.sel{user-select:all}
.rating{font-weight:500;display:block}
.steps{margin-top:4px}.steps summary{cursor:pointer;color:var(--mute);font-size:13px}
.steps .pre{margin:6px 0 2px;padding:8px 10px;background:var(--bg);border:1px solid var(--line);color:var(--text);font-size:13px;max-width:80ch}
.chgs{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:8px 32px}
.chg h3{margin:8px 0 4px;color:var(--text)}
.chg ul{margin:0;padding:0 0 0 16px}.chg li{padding:2px 0;overflow-wrap:anywhere}
.chg details summary{cursor:pointer;color:var(--mute);padding:2px 0}
#changes{scroll-margin-top:60px}
h3{font-size:14px;font-weight:500;margin:16px 0 8px;color:var(--mute)}
.score{display:grid;grid-template-columns:auto 1fr;gap:2px 14px;align-items:baseline;max-width:760px}
.score b{font-size:28px;font-weight:500;line-height:1}
.score span{color:var(--mute)}
.bar.big{grid-column:1/-1;height:8px;margin-top:8px;position:relative;overflow:visible}
.score-chart{margin:14px 0 4px;max-width:760px}.score-chart svg{width:100%;height:auto;display:block}
.score-chart .grid{stroke:var(--line)}.score-chart .line{fill:none;stroke:var(--acc);stroke-width:2;stroke-linejoin:round}
.score-chart .dot{fill:var(--acc)}.score-chart text{fill:var(--mute);font-size:12px}
.score-chart figcaption{color:var(--mute);font-size:13px;margin-top:2px}
.bar.big em{position:absolute;top:-3px;width:2px;height:14px;background:var(--text);opacity:.6}
.note .fix,.missing .fix{display:block;margin-top:4px;color:var(--text)}
.missing{list-style:none;margin:0;padding:0}
.missing li{padding:8px 0;border-bottom:1px solid var(--line)}
.missing a{color:inherit;text-decoration:none}.missing a:hover b{text-decoration:underline}
.missing b{font-weight:500}
.missing .why{display:block;color:var(--mute);margin-top:2px}
.key{margin:0 0 20px;background:var(--panel);border:1px solid var(--line)}
.key summary{cursor:pointer;padding:8px 12px;color:var(--mute)}
.key summary:hover{color:var(--text)}
.key[open] summary{border-bottom:1px solid var(--line)}
.key dl{margin:0;padding:4px 12px 8px}
.key dl div{display:grid;grid-template-columns:170px 1fr;gap:12px;padding:6px 0}
.key dt{color:var(--mute)}.key dd{margin:0;max-width:110ch}
.key b{font-weight:500}
.bar{display:block;height:4px;background:var(--tag);margin-top:5px;min-width:80px}
.bar i{display:block;height:100%;background:var(--acc)}
.bar.full i{background:var(--warn)}.bar.over i{background:var(--bad)}
td .bar{display:inline-block;width:100px;vertical-align:middle;margin:0 0 0 8px}
@media print{tr,td,.act,.checks li,details{break-inside:avoid}h2,h3{break-after:avoid}:root{--bg:#fff;--panel:#fff;--line:#d3d7da;--text:#1b1f23;--mute:#555c63;--dim:#80878e;--acc:#59626b;--good:#3e6e55;--warn:#7a6330;--bad:#9c3b33;--tag:#eceeef;color-scheme:light}
nav,.tools,.key{display:none}.tab{display:block!important;break-before:page}.tab:first-of-type{break-before:auto}body{background:#fff}.tw{overflow:visible;border-color:#d3d7da}th{position:static}tr{break-inside:avoid}
h2,h3{break-after:avoid}.score,.chg,.facts div,.checks li{break-inside:avoid}
.tab::before{content:attr(aria-label);display:block;font-size:17px;font-weight:600;margin:0 0 12px}.tab#t-overview::before{display:none}}
`;

const SCRIPT = `
(function(){
var tabs=[].slice.call(document.querySelectorAll('nav a'));
function show(id){var el=id&&!document.getElementById('t-'+id)?document.getElementById(id):null,box=el&&el.closest('.tab');
if(box){id=box.id.slice(2)}
var t=document.getElementById('t-'+id)?id:'overview';tabs.forEach(function(a){a.classList.toggle('on',a.getAttribute('href')==='#'+t)});[].forEach.call(document.querySelectorAll('.tab'),function(s){s.classList.toggle('on',s.id==='t-'+t)});
if(el){setTimeout(function(){el.scrollIntoView()},0);return true}}
window.addEventListener('hashchange',function(){if(!show(location.hash.slice(1)))window.scrollTo(0,0)});
show(location.hash.slice(1));
[].forEach.call(document.querySelectorAll('th button'),function(b){b.addEventListener('click',function(){
 var th=b.parentNode,table=th.closest('table'),col=+th.dataset.col,asc=!th.classList.contains('asc');
 [].forEach.call(table.querySelectorAll('th'),function(x){x.classList.remove('asc','desc')});th.classList.add(asc?'asc':'desc');
 var tb=table.tBodies[0],rows=[].slice.call(tb.rows);
 rows.sort(function(a,b){var x=a.cells[col].dataset.v,y=b.cells[col].dataset.v,nx=parseFloat(x),ny=parseFloat(y);
  var r=(!isNaN(nx)&&!isNaN(ny)&&String(nx)===x&&String(ny)===y)?nx-ny:x.localeCompare(y);return asc?r:-r});
 rows.forEach(function(r){tb.appendChild(r)});});});
[].forEach.call(document.querySelectorAll('[data-filter]'),function(inp){inp.addEventListener('input',function(){
 var id=inp.dataset.filter,q=inp.value.trim().toLowerCase(),n=0;
 [].forEach.call(document.getElementById(id).tBodies[0].rows,function(r){var hit=!q||r.textContent.toLowerCase().indexOf(q)>=0;r.hidden=!hit;if(hit)n++});
 document.querySelector('[data-count="'+id+'"]').textContent=n.toLocaleString('en-GB');});});
})();`;

/**
 * @param {object} d  output of collect()
 * @param {{tenantName, adminUpn, appVersion}} meta
 */
function render(d, meta) {
  const now = d.generatedAt;
  const hasExchange = !d.notes.exchange;
  const tabs = [
    ['overview', 'Overview', overview(d, meta)],
    ['admins', 'Admins', admins(d)],
    ['users', `Users`, users(d, now)],
    ['groups', 'Groups', groups(d)],
    ['licences', 'Licences', licences(d)],
    ['billing', 'Billing', billing(d)],
    ['mailboxes', 'Mailboxes', mailboxes(d)],
    ['contacts', 'Contacts', contacts(d)],
    ['devices', 'Devices', devices(d, now)],
    ['mail', 'Mail settings', mail(d)],
    ['recent', 'Recent mail', recent(d)],
  ].filter(([key]) => hasExchange || !['contacts', 'recent'].includes(key));
  const title = `${meta.tenantName} – Microsoft 365 report – ${date(now)}`;
  return `<!doctype html>
<html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="generator" content="TenantHop ${esc(meta.appVersion || '')}">
<title>${esc(title)}</title><style>${CSS}</style></head>
<body>
<header><h1>${esc(meta.tenantName)}</h1><div class="meta">Microsoft 365 report, ${esc(dateTime(now))}${meta.adminUpn ? `<br>Signed in as ${esc(meta.adminUpn)}` : ''}${meta.appVersion ? `<br>TenantHop ${esc(meta.appVersion)}` : ''}</div></header>
<nav>${tabs.map(([k, label]) => `<a href="#${k}">${esc(label)}</a>`).join('')}</nav>
<main>${tabs.map(([k, label, html]) => `<div class="tab" id="t-${k}" aria-label="${esc(label)}">${html}</div>`).join('')}</main>
<script>${SCRIPT}</script>
</body></html>`;
}

// A short summary kept alongside the report for the reports list.
const SUMMARY_DAY = 24 * 60 * 60 * 1000;

// For the health badges in the tenant list: Secure Score, the soonest licence renewal or
// trial end, and how many mail domains passed the DNS checks.
function healthSummary(d) {
  const now = d.generatedAt || Date.now();
  const s = d.secureScore;
  const score = s && s.max > 0 ? { current: Math.round(s.current * 10) / 10, max: s.max, pct: Math.round((s.current / s.max) * 100) } : null;
  const upcoming = (list) =>
    list
      .filter((l) => l.nextDate && l.nextDate >= now - SUMMARY_DAY && l.subStatus !== 'Replaced')
      .sort((a, b) => a.nextDate - b.nextDate)
      .map((l) => ({ at: l.nextDate, name: l.name, trial: !!l.trial }))[0] || null;
  // Replaced licences (ended, but everyone has another one) aren't a problem.
  const paid = (d.licences || []).filter((l) => (!l.free || l.trial) && l.subStatus !== 'Replaced');
  const expired = paid.filter((l) => l.subStatus === 'Expired' || /suspended/i.test(l.status || '')).map((l) => l.name);
  // Not renewed and in Microsoft's grace period: still working, but about to stop.
  const lapsing = paid.filter((l) => !expired.includes(l.name) && (l.subStatus === 'Warning' || /warning/i.test(l.status || ''))).map((l) => l.name);
  const checks = Array.isArray(d.mailChecks) ? d.mailChecks : [];
  const count = (st) => checks.filter((m) => m.status === st).length;
  return {
    score,
    renewal: upcoming(paid.filter((l) => !l.trial)),
    trial: upcoming(paid.filter((l) => l.trial)),
    expired,
    lapsing,
    mail: checks.length ? { domains: checks.length, fix: count('FIX'), warn: count('WARN'), ok: count('OK'), error: count('ERROR'), fixDomains: checks.filter((m) => m.status === 'FIX').map((m) => m.domain) } : null,
  };
}

function summary(d) {
  const missing = missingParts(d);
  return {
    ...healthSummary(d),
    // For the Overview pages: the baseline, licences and Secure Score over time.
    baseline: baseline(d),
    licenceUse: licenceUse(d),
    scoreHistory: d.secureScore ? weeklyScores(d.secureScore.history) : [],
    mailboxFull: mailboxUse(d),
    // Licences bought as several subscriptions (for the tidy-up plan): those in use, soonest first.
    licenceSubs: (d.licences || [])
      .filter((l) => !l.free && Array.isArray(l.subs) && l.subs.filter((x) => !x.ended).length > 1)
      .map((l) => ({ name: l.name, subs: l.subs.filter((x) => !x.ended).map((x) => ({ seats: x.seats, next: x.next || null, created: x.created || null, trial: !!x.trial, autoRenew: x.autoRenew == null ? null : x.autoRenew })) })),
    // Who's billed and how they pay (cards by type and last 4 digits only).
    billing: billingSummary(d),
    comingUp: comingUp(d),
    renewals: renewals(d),
    users: d.users.filter((u) => !u.guest).length,
    mailboxes: d.notes.exchange || d.notes.mailboxes ? null : d.mailboxes.length,
    issues: d.checks.filter((c) => c.level !== 'info').length,
    partial: missing.length > 0,
    missing: missing.map((p) => ({ name: p.name, kind: p.kind })),
  };
}

// A card's expiry ("03/2028", "3/2028" or "2028-03") as the last moment of that month.
function cardEnd(expires) {
  const s = String(expires || '').trim();
  let m = /^(\d{1,2})\s*\/\s*(\d{2}|\d{4})$/.exec(s);
  let month;
  let year;
  if (m) {
    month = Number(m[1]);
    year = Number(m[2].length === 2 ? `20${m[2]}` : m[2]);
  } else if ((m = /^(\d{4})-(\d{1,2})/.exec(s))) {
    year = Number(m[1]);
    month = Number(m[2]);
  } else return null;
  if (!(month >= 1 && month <= 12)) return null;
  return Date.UTC(year, month, 1) - 1;
}

/**
 * Dated things coming up for a tenant, for the Overview and tenant page to remind about:
 * [{ kind: 'card'|'app'|'domain'|'seats', at, text, ... }]. The window decides how near is near.
 */
function comingUp(d) {
  const out = [];
  const b = d.billing && !d.billing.why ? d.billing : null;
  // Cards that run out before the next renewal they'd pay for.
  if (b) {
    for (const p of b.profiles || []) {
      const renewing = (b.subs || []).filter((x) => ACTIVE_BILLING(x) && x.autoRenew !== false && x.termEnd && (!x.profileId || !p.id || x.profileId === p.id)).sort((x, y) => x.termEnd - y.termEnd);
      for (const c of p.cards || []) {
        const end = cardEnd(c.expires);
        if (!end) continue;
        const next = renewing.find((x) => x.termEnd > end) ? renewing.find((x) => x.termEnd > end) : null;
        const card = `${c.brand || 'Card'}${c.last4 ? ` ending ${c.last4}` : ''}`;
        out.push({
          kind: 'card',
          at: end,
          card,
          before: next ? { name: next.name, at: next.termEnd } : null,
          text: next ? `${card} expires ${c.expires}, before ${next.name} renews` : `${card} expires ${c.expires}`,
        });
      }
    }
  }
  // App secrets and certificates.
  const KIND = { secret: 'secret', certificate: 'certificate', sso: 'single sign-on certificate' };
  for (const c of d.appCreds || []) out.push({ kind: 'app', at: c.end, text: `${c.app}: its ${KIND[c.kind] || c.kind} runs out` });
  // Domain names.
  for (const x of d.domainExpiry || []) if (x.expires) out.push({ kind: 'domain', at: x.expires, text: `${x.domain} has to be renewed${x.registrar ? ` with ${x.registrar}` : ''}` });
  // Seats nobody uses, before the subscription renews (most can only be lowered then).
  for (const l of d.licences || []) {
    if (l.free || !l.total) continue;
    const spare = Math.max(0, l.total - (l.used || 0));
    if (!spare) continue;
    const live = (l.subs || []).filter((x) => !x.ended && !x.trial && x.next && x.autoRenew !== false);
    const next = live.sort((x, y) => x.next - y.next)[0];
    if (!next) continue;
    // Already lowered for renewal? Microsoft's billing gives the number each subscription renews
    // with, where billing could be read. null: not known.
    const known = live.filter((x) => x.renewSeats != null);
    const lowered = known.length ? known.reduce((n, x) => n + Math.max(0, (x.seats || 0) - x.renewSeats), 0) : null;
    const item = { kind: 'seats', at: next.next, licence: l.name, spare, seats: next.seats, lowered, renewSeats: next.renewSeats != null ? next.renewSeats : null };
    if (lowered != null && lowered >= spare) item.text = `${l.name} is lowered for renewal: ${lowered} seat${lowered === 1 ? '' : 's'} fewer, so the ${spare} unused ${spare === 1 ? 'goes' : 'go'} when it renews`;
    else if (lowered) item.text = `${spare} unused ${l.name} seat${spare === 1 ? '' : 's'}: lowered by ${lowered} for renewal, ${spare - lowered} more to lower before it renews`;
    else item.text = `${spare} unused ${l.name} seat${spare === 1 ? '' : 's'}: lower the number before it renews`;
    out.push(item);
  }
  return out.sort((x, y) => x.at - y.at).slice(0, 60);
}

function billingSummary(d) {
  const b = d.billing;
  if (!b) return { read: false, why: d.notes.billing || '' };
  return {
    read: true,
    why: b.why || '',
    profiles: (b.profiles || []).map((p) => ({ name: p.name, billTo: p.billTo, email: p.email || '', cardsWhy: p.cardsWhy || '', cards: p.cards.map((c) => ({ brand: c.brand, kind: c.kind, last4: c.last4, expires: c.expires })) })),
    active: (b.subs || []).filter(ACTIVE_BILLING).length,
    autoRenewOff: (b.subs || []).filter((x) => x.autoRenew === false && !/^(deleted|cancelled|expired|disabled)$/i.test(x.status)).map((x) => ({ name: x.name, at: x.termEnd, seats: x.seats })),
  };
}

// Adds what changed since the last report to a summary (kept with the report).
function withChanges(sum, changes) {
  return changes ? { ...sum, changes: changes.count, changesSince: changes.since, changeGroups: changes.groups.map((g) => ({ title: g.title, n: g.items.length, items: g.items.slice(0, 5) })), urgent: (changes.urgent || []).slice(0, 20) } : sum;
}

module.exports = { render, summary, healthSummary, withChanges, esc, missingParts, scoreChart, date };
