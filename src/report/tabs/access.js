'use strict';
// The Conditional Access tab: each policy in words (who, which apps, when, what it requires),
// and the gaps worth knowing about: admins MFA doesn't reach, the emergency access account,
// and policies left in report-only.

const { caGaps } = require('../ca');
const { cell, date, esc, maybeWhen, note, plural, table, tag, text } = require('../html');

const list = (xs, none = '') => (xs && xs.length ? xs.map(esc).join('<br>') : none ? `<span class="dim">${esc(none)}</span>` : '');

function gapsHtml(d) {
  const g = caGaps(d);
  if (!g) return '';
  const items = [];
  if (g.unprotected.length) items.push(['bad', `MFA isn't required for ${plural(g.unprotected.length, 'admin')}: ${g.unprotected.map((u) => `${u.name} (${u.why})`).join('; ')}. An admin without MFA is the account attackers want most.`]);
  if (!g.mfaPolicies) items.push(['warn', 'No policy that is on requires MFA for every app, every time someone signs in.']);
  if (g.emergency.length) items.push(['ok', `Emergency access: ${g.emergency.join(' and ')}, a Global Administrator left out of every policy, so a broken policy can't lock everyone out. Keep the password somewhere safe, and check its sign-ins now and then.`]);
  else if (g.noEmergency) items.push(['warn', "No emergency access account: every Global Administrator is covered by the MFA policies, so if MFA or a policy breaks, nobody can get in to fix it. Microsoft recommends one or two cloud-only Global Admins left out of every policy."]);
  for (const r of g.reportOnly) items.push(['warn', `${r.name} has been in report-only since ${date(r.since)}, so it records what it would do but enforces nothing.`]);
  if (!items.length) return '';
  return `<ul class="checks">${items.map(([lvl, t]) => `<li class="${lvl === 'ok' ? 'info' : lvl}">${esc(t)}</li>`).join('')}</ul>`;
}

function caTab(d) {
  const pols = d.security.caPolicies;
  if (pols == null) return `<section><h2>Conditional Access</h2>${note(d, 'ca') || '<p class="lead">Not available.</p>'}</section>`;
  if (!pols.length) return `<section><h2>Conditional Access</h2><p class="lead">No policies. ${d.security.securityDefaults ? 'Security defaults are on, which require MFA instead.' : 'Security defaults are off too, so nothing requires MFA.'}</p></section>`;
  const detailed = pols.some((p) => p.ids);
  const on = pols.filter((p) => p.state === 'On').length;
  const rows = pols
    .slice()
    .sort((a, b) => ['On', 'Report only', 'Off'].indexOf(a.state) - ['On', 'Report only', 'Off'].indexOf(b.state) || a.name.localeCompare(b.name))
    .map((p) =>
      detailed
        ? [
            text(p.name),
            cell(p.state === 'On' ? tag('On', 'good') : p.state === 'Off' ? tag('Off') : tag(p.state, 'warn'), p.state),
            cell(`${list(p.users, 'Nobody')}${p.excluded.length ? `<span class="sub">Except ${p.excluded.map(esc).join(', ')}</span>` : ''}`, ''),
            cell(`${list(p.apps, 'None')}${p.appsExcluded.length ? `<span class="sub">Except ${p.appsExcluded.map(esc).join(', ')}</span>` : ''}${p.when.length ? `<span class="sub">${p.when.map(esc).join('<br>')}</span>` : ''}`, ''),
            cell(`${p.controls.length ? esc(p.controls.join(p.operator === 'OR' ? ' or ' : ' and ')) : '<span class="dim">Nothing</span>'}${p.session.length ? `<span class="sub">${p.session.map(esc).join('<br>')}</span>` : ''}`, ''),
            maybeWhen(p.modified),
          ]
        : [text(p.name), cell(p.state === 'On' ? tag('On', 'good') : p.state === 'Off' ? tag('Off') : tag(p.state, 'warn'), p.state), maybeWhen(p.modified)]
    );
  const cols = detailed
    ? [{ label: 'Policy', wide: true }, { label: 'State' }, { label: 'Applies to' }, { label: 'Apps and conditions' }, { label: 'Requires' }, { label: 'Changed' }]
    : [{ label: 'Policy', wide: true }, { label: 'State' }, { label: 'Changed' }];
  return `<section><h2>Conditional Access <span class="dim">${plural(on, 'policy', 'policies')} on</span></h2>
    ${gapsHtml(d)}
    ${detailed ? '' : '<p class="lead">Run the report again to see who and what each policy covers.</p>'}
    ${table('ca', cols, rows, { filter: pols.length > 8 })}</section>`;
}

module.exports = { caTab };
