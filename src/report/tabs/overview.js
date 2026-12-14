'use strict';
// Tenant report: the report's Overview tab: the summary, what changed, and what the report couldn't include.

const { baselineSection, secureScore } = require('./security');
const { cell, date, dateTime, esc, facts, maybeWhen, missingParts, note, num, plural, table, tag, text } = require('../html');
const { domainRenewal, licenceTable } = require('./licences');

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

module.exports = { overview };
