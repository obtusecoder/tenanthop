'use strict';
// Tenant report: the Mailboxes and Mail tabs: mailbox sizes, mail settings, mail checks and recent mail.

const { bar, cell, esc, facts, maybeWhen, note, num, size, table, tag, text, when } = require('../html');
const { dkimView } = require('../../mailcheck');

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
  const dkim = dkimView(m);
  const dkimSkipped = !dkim.rows.length;
  const summaryLine =
    !fix && !rec && dkimSkipped
      ? `Nothing to change: SPF and DMARC are in place. DKIM wasn't checked: ${esc(dkim.note)}`
      : !fix && !rec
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
  const dkimRows = dkimSkipped
    ? [['DKIM', `<span class="dim">Not checked: ${esc(dkim.note)}</span>`]]
    : dkim.rows.map((r) => {
        const list = /\s/.test(r.name);
        const who = r.provider ? ` <span class="dim">(${esc(r.provider)})</span>` : '';
        const label = list ? 'DKIM' : `DKIM ${esc(r.name.replace(/\._domainkey$/, ''))}`;
        if (r.state === 'missing') return [label, `<span class="bad-t">Missing</span>${list ? ` <span class="dim">(looked for ${esc(r.name)})</span>` : ''}${who}`];
        if (r.state === 'wrong') return [label, `<span class="bad-t">Wrong:</span> <span class="mono">${esc(r.value)}</span>${who}`];
        return [label, `<span class="mono pre">${esc(r.value)}</span>${who}`];
      });
  const rows = [
    ['MX', m.mx.hosts.length ? `${esc(m.mx.hosts.join(', '))}${m.mx.provider || m.mx.microsoft ? ` <span class="dim">(${esc(m.mx.provider || 'Microsoft 365')})</span>` : ''}` : '<span class="dim">None</span>'],
    ['SPF', spf.record ? `<span class="mono pre">${esc(spf.record)}</span><span class="sub">${spf.lookups > 10 ? `${spf.lookups} DNS lookups, over the limit of 10` : `${spf.lookups} of the 10 DNS lookups allowed`}${spf.breakdown && spf.breakdown.length ? `: ${esc(spf.breakdown.map((b) => `${b.term} ${b.lookups}`).join(', '))}` : ''}</span>` : '<span class="bad-t">Missing</span>'],
    ['DMARC', dm.record ? `<span class="mono pre">${esc(dm.record)}</span>` : '<span class="bad-t">Missing</span>'],
    ...dkimRows,
  ];
  if (dk.enabled != null) rows.push(['DKIM signing', dk.enabled ? 'On in Microsoft 365' : '<span class="bad-t">Off in Microsoft 365</span>']);
  return `<div class="mc"><h3>${esc(m.domain)} ${tag(label, kind)}</h3><p>${summaryLine}</p>
    ${list ? `<ol class="acts">${list}</ol>` : ''}
    <details class="cur"${m.status === 'OK' ? ' open' : ''}><summary>Current records</summary>${facts(rows)}</details></div>`;
}

function mailChecks(d) {
  if (!d.mailChecks || !d.mailChecks.length) return note(d, 'mailChecks');
  return `<section id="mailchecks"><h2>Mail domain checks <span class="dim">${d.mailChecks.length}</span></h2>
    <p class="lead small">From public DNS when the report was made: MX, SPF (with the 10-lookup limit), DMARC and DKIM, for Microsoft 365 and other common mail providers${d.dkim.length ? ', compared with the DKIM values Exchange expects' : ''}.</p>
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

module.exports = { mail, mailboxes, recent };
