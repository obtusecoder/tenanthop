'use strict';
// The Threats tab: accounts that may be compromised (and why), open Defender alerts, inbox rules
// that send mail outside or hide it, sign-ins from unusual countries, and recent account changes.

const { weigh } = require('../compromise');
const { MS_HOST } = require('./securescore');
const { cell, date, dateTime, esc, note, num, plural, table, tag, text } = require('../html');
const { AUDIT_DAYS } = require('../steps/threats');

const SEVERITY = { high: ['High', 'bad'], medium: ['Medium', 'warn'], low: ['Low', ''], informational: ['Information', ''] };
const fixLink = (task, values, label) => `<a class="fixlink" href="fix?task=${encodeURIComponent(task)}&amp;v=${encodeURIComponent(JSON.stringify(values))}">${esc(label)}</a>`;
const openLink = (url, label = 'Open in TenantHop') => (MS_HOST.test(url || '') ? `<a class="fixlink" href="open?u=${encodeURIComponent(url)}">${esc(label)}</a>` : '');

function accountsHtml(w) {
  const flagged = w.accounts.filter((a) => a.level === 'flag');
  const check = w.accounts.filter((a) => a.level === 'check');
  const card = (a) => `<div class="threat ${a.level}">
      <h3>${esc(a.name)} <span class="dim">${esc(a.upn)}</span> ${a.level === 'flag' ? tag('Possibly compromised', 'bad') : tag('Worth checking', 'warn')}</h3>
      <ul>${a.signs.map((s) => `<li>${s.serious ? '' : '<span class="dim">Minor:</span> '}${esc(s.text)}</li>`).join('')}</ul>
      <p>${fixLink('user-hacked', { mailbox: a.upn }, 'Hacked account: lock it down…')} ${fixLink('mbx-rules', { mailbox: a.upn }, 'Show inbox rules and forwarding…')}</p>
    </div>`;
  if (!flagged.length && !check.length) return '<p class="lead">No account has a serious sign.</p>';
  return `${flagged.length ? `<p class="lead">${plural(flagged.length, 'account has', 'accounts have')} two or more serious signs. Treat ${flagged.length === 1 ? 'it' : 'them'} as compromised until you've checked: block sign-in, sign out everywhere, reset the password, and remove any rules or forwarding you don't recognise.</p>${flagged.map(card).join('')}` : ''}
    ${check.length ? `<h3 class="sub-h">Worth checking <span class="dim">${num(check.length)}</span></h3><p class="lead small">One serious sign each. On its own it may have an ordinary reason (someone travelling, forwarding they set up themselves), so check with the person.</p>${check.map(card).join('')}` : ''}`;
}

function alertsHtml(d) {
  const alerts = d.threats.alerts;
  if (!Array.isArray(alerts)) return note(d, 'alerts') || '<p class="lead">Not read.</p>';
  if (!alerts.length) return '<p class="lead">No open alerts from the last 90 days.</p>';
  return table(
    'alerts',
    [{ label: 'Alert', wide: true }, { label: 'Severity' }, { label: 'Who' }, { label: 'Raised' }, { label: '' }],
    alerts.map((a) => [
      cell(`${esc(a.title)}${a.status === 'inProgress' ? ` ${tag('In progress')}` : ''}${a.description ? `<span class="sub">${esc(a.description)}</span>` : ''}${a.action ? `<details class="steps"><summary>What to do</summary><div class="pre">${esc(a.action)}</div></details>` : ''}`, a.title.toLowerCase()),
      cell(tag(...(SEVERITY[a.severity] || [a.severity || 'Unknown', ''])), ['high', 'medium', 'low', 'informational'].indexOf(a.severity)),
      cell(a.users.length ? a.users.map(esc).join('<br>') : '<span class="dim">Not named</span>', a.users.join(',')),
      cell(`<span class="nw">${esc(date(a.created))}</span>`, a.created || 0),
      cell(openLink(a.url), ''),
    ]),
    { filter: alerts.length > 10 }
  );
}

function rulesHtml(d, w) {
  if (!Array.isArray(d.threats.inboxRules)) return note(d, 'inboxRules') || '<p class="lead">Not read.</p>';
  const checked = d.threats.inboxRulesChecked || 0;
  if (!w.rules.length) return `<p class="lead">None in the ${plural(checked, 'mailbox', 'mailboxes')} checked.${note(d, 'inboxRules')}</p>`;
  return `${note(d, 'inboxRules')}${table(
    'rules',
    [{ label: 'Mailbox' }, { label: 'Rule', wide: true }, { label: '' }],
    w.rules.map((r) => [text(r.mailbox), cell(r.signs.map((s) => esc(s.text.replace(/^Inbox rule /, 'Rule '))).join('<br>'), r.name.toLowerCase()), cell(fixLink('mbx-rules', { mailbox: r.mailbox }, 'Show rules…'), '')]),
    { filter: false }
  )}<p class="lead small">From the ${plural(checked, 'mailbox', 'mailboxes')} checked. Rules that are turned off aren't counted.</p>`;
}

function signInsHtml(d) {
  const s = d.threats.signIns;
  if (!s) return note(d, 'signInPlaces') || '<p class="lead">Not read.</p>';
  const usual = `Usual for this company: ${s.usual.length ? s.usual.map(esc).join(', ') : 'not enough sign-ins to tell'}.`;
  if (!s.unusual.length) return `<p class="lead">None in the last ${s.days} days. ${usual}</p>`;
  return `<p class="lead">${usual}${s.capped ? ' Only the newest 10,000 sign-ins were read.' : ''}</p>${table(
    'places',
    [{ label: 'Who' }, { label: 'Where' }, { label: 'Times', num: true }, { label: 'Last' }, { label: 'App' }],
    s.unusual.map((e) => [text(e.upn), cell(`${esc(e.city ? `${e.city}, ` : '')}${esc(e.country)}${e.ip ? `<span class="sub mono">${esc(e.ip)}</span>` : ''}`, e.country), cell(num(e.count), e.count), cell(`<span class="nw">${esc(dateTime(e.last))}</span>`, e.last), text(e.app)]),
    { filter: false }
  )}`;
}

const AUDIT_WORDS = { role: 'Admin role added', consent: 'App approved', method: 'Sign-in method added', methodRemoved: 'Sign-in method removed', passwordReset: 'Password reset', passwordChanged: 'Password changed' };
function changesHtml(d) {
  const a = d.threats.audits;
  if (!Array.isArray(a)) return note(d, 'audits') || '<p class="lead">Not read.</p>';
  if (!a.length) return `<p class="lead">None in the last ${AUDIT_DAYS} days.</p>`;
  return table(
    'acct-changes',
    [{ label: 'When' }, { label: 'Change' }, { label: 'Account' }, { label: 'Detail', wide: true }, { label: 'By' }],
    a.map((x) => [cell(`<span class="nw">${esc(dateTime(x.at))}</span>`, x.at), text(AUDIT_WORDS[x.kind] || x.kind), text(x.user), text(x.what), text(x.by && x.by.toLowerCase() !== x.user ? x.by : '')]),
    { filter: a.length > 10 }
  );
}

function threatsTab(d) {
  // Made before 2.8.0, or rebuilt from one: none of it was recorded ('info' notes).
  const older = ['riskyUsers', 'alerts', 'audits', 'signInPlaces', 'inboxRules'].every((k) => d.noteKinds && d.noteKinds[k] === 'info');
  if (!d.threats || older) return '<section><h2>Threats</h2><p class="lead">This report was made before TenantHop looked for threats. Run the report again to include them.</p></section>';
  const w = weigh(d);
  const risky = Array.isArray(d.threats.riskyUsers) ? d.threats.riskyUsers : null;
  return `<section><h2>Possibly compromised accounts</h2>
      <p class="lead small">An account is listed as possibly compromised only with two or more different serious signs: an inbox rule that sends mail outside, one that hides mail, forwarding outside, Microsoft rating the user risky, an open medium or high alert about them, or a sign-in from a country the company doesn't use. Minor changes (a new sign-in method, a password reset, an admin role, an app approved) never flag an account; they're shown with it for context, and under Recent account changes.</p>
      ${accountsHtml(w)}</section>
    <section><h2>Security alerts <span class="dim">from Microsoft Defender, open</span></h2>${alertsHtml(d)}</section>
    <section><h2>Inbox rules that send mail outside or hide it</h2>${rulesHtml(d, w)}</section>
    <section><h2>Sign-ins from unusual countries <span class="dim">last ${(d.threats.signIns && d.threats.signIns.days) || 7} days</span></h2>${signInsHtml(d)}</section>
    <section><h2>Risky users <span class="dim">rated by Microsoft</span></h2>${
      risky == null
        ? note(d, 'riskyUsers') || '<p class="lead">Not read.</p>'
        : risky.length
          ? table('risky', [{ label: 'User', wide: true }, { label: 'Risk' }, { label: 'Since' }], risky.map((r) => [text(r.name || r.upn), cell(r.state === 'confirmedCompromised' ? tag('Confirmed compromised', 'bad') : tag(r.level ? r.level[0].toUpperCase() + r.level.slice(1) : 'Raised', r.level === 'high' ? 'bad' : r.level === 'medium' ? 'warn' : ''), r.level), cell(`<span class="nw">${esc(date(r.at))}</span>`, r.at || 0)]), { filter: false })
          : '<p class="lead">None.</p>'
    }</section>
    <section><h2>Recent account changes <span class="dim">last ${AUDIT_DAYS} days</span></h2>${changesHtml(d)}</section>`;
}

module.exports = { threatsTab };
