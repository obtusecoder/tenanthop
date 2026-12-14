'use strict';
// Tenant report: the Admins, Users and Groups tabs, apps that sign in with a secret, and contacts.

const { DAY, cell, date, esc, maybeWhen, mfaCell, note, num, plural, table, tag, text } = require('../html');

// Apps that sign in with a secret or certificate, soonest to run out first.
function appCredsPart(d) {
  const list = d.appCreds || [];
  if (!list.length) return d.notes.apps ? `<section><h2>App secrets and certificates</h2>${note(d, 'apps')}</section>` : '';
  const now = d.generatedAt || Date.now();
  const KIND = { secret: 'Secret', certificate: 'Certificate', sso: 'Single sign-on certificate' };
  return `<section><h2>App secrets and certificates <span class="dim">${list.length}</span></h2>
    <p class="lead small">Scanners, accounts software, backup tools and other apps sign in to Microsoft 365 with a secret or certificate that runs out. When it runs out, the app stops working until a new one is made (Entra admin centre, App registrations, the app, Certificates &amp; secrets) and put into the app. The date shown is when the app's newest one runs out.</p>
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
              upnCell(m.upn),
              m.kind === 'user' ? mfaCell(u) : cell('', ''),
              cell(u ? (u.enabled ? '<span class="nw">Allowed</span>' : tag('Blocked', 'bad')) : '', u ? Number(u.enabled) : ''),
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

// Mailbox types by username and address, to mark shared, room and equipment mailboxes among the users.
const KIND_WORDS = { Shared: 'Shared mailbox', Room: 'Room mailbox', Equipment: 'Equipment mailbox' };
function mailboxKinds(d) {
  const by = new Map();
  for (const m of Array.isArray(d.mailboxes) ? d.mailboxes : []) {
    if (!KIND_WORDS[m.type]) continue;
    for (const a of [m.upn, m.address]) if (a) by.set(String(a).toLowerCase(), m.type);
  }
  return (u) => by.get(String(u.upn || '').toLowerCase()) || by.get(String(u.mail || '').toLowerCase()) || '';
}

// A username that only breaks onto a second line after the @, never in the middle of a word.
const upnCell = (upn) => {
  const v = String(upn || '');
  const at = v.lastIndexOf('@');
  return cell(at > 0 ? `<span class="nw">${esc(v.slice(0, at + 1))}</span><wbr><span class="nw">${esc(v.slice(at + 1))}</span>` : esc(v), v.toLowerCase());
};

function users(d, now) {
  const kindOf = mailboxKinds(d);
  const hasSignIn = d.users.some((u) => u.lastSignIn !== undefined);
  const hasMfa = d.users.some((u) => u.mfa && !u.guest && !isAdmin(d, u.id));
  const cols = [{ label: 'Name', wide: true }, { label: 'Username' }, { label: 'Licences' }, { label: 'Sign-in' }];
  if (hasMfa) cols.push({ label: 'MFA methods' });
  if (hasSignIn) cols.push({ label: 'Last sign-in' });
  cols.push({ label: 'Password changed' }, { label: 'Created' });
  const rows = d.users.map((u) => {
    const r = [
      cell(`${esc(u.name)}${kindOf(u) ? ' ' + tag(KIND_WORDS[kindOf(u)]) : ''}${u.guest ? ' ' + tag('Guest') : ''}${u.synced ? ' ' + tag('Synced') : ''}${u.jobTitle ? `<span class="sub">${esc(u.jobTitle)}</span>` : ''}`, u.name.toLowerCase()),
      upnCell(u.upn),
      cell(u.licences.length ? esc(u.licences.join(', ')) : '<span class="dim">None</span>', u.licences.join(',').toLowerCase() || '~'),
      cell(u.enabled ? '<span class="nw">Allowed</span>' : tag('Blocked', 'bad'), Number(u.enabled)),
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
  const shared = n((u) => kindOf(u) === 'Shared');
  const rooms = n((u) => kindOf(u) === 'Room' || kindOf(u) === 'Equipment');
  const mailboxPart = shared || rooms ? ` ${[shared && plural(shared, 'is a shared mailbox', 'are shared mailboxes'), rooms && plural(rooms, 'is a room or equipment mailbox', 'are room or equipment mailboxes')].filter(Boolean).join(' and ')}, so normally blocked from signing in.` : '';
  return `${note(d, 'users', 'signins', 'mfa')}
    <p class="lead">${plural(n((u) => !u.guest), 'member')}, ${plural(n((u) => u.guest), 'guest')}. ${num(n((u) => u.licences.length))} licensed, ${num(n((u) => !u.licences.length && !u.guest))} unlicensed, ${num(n((u) => !u.enabled))} blocked.${mailboxPart}</p>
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

function contacts(d) {
  if (d.notes.exchange) return note(d, 'exchange');
  return `${note(d, 'contacts')}
    <section><h2>Contacts <span class="dim">${d.contacts.length}</span></h2>${table('contacts', [{ label: 'Name', wide: true }, { label: 'Email' }, { label: '' }], d.contacts.map((c) => [text(c.name), text(c.address), cell(c.hidden ? tag('Hidden') : '', Number(c.hidden))]), { empty: 'No contacts.' })}</section>
    <section><h2>Mail users <span class="dim">${d.mailUsers.length}</span></h2>${table('mailusers', [{ label: 'Name', wide: true }, { label: 'Email' }, { label: 'Username' }], d.mailUsers.map((c) => [text(c.name), text(c.address), text(c.upn)]), { empty: 'No mail users.' })}</section>`;
}

module.exports = { admins, contacts, groups, users };
