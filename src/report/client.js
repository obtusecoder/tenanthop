'use strict';
// A short summary of a report for the client: plain words, no admin detail, made to print
// as a PDF (A4, portrait). Built from the summary kept with each report, so it works for any
// report made since 1.8.0 without opening the full report.

const { esc, scoreChart, date } = require('./render');
const { leftOut, leftOutWhy } = require('./skus');
const { plural } = require('../words');

// Why each baseline check matters, for someone who doesn't run Microsoft 365.
const WHY = {
  compromised: 'Signs that someone else got into an account, such as mail quietly sent outside the company. Acting quickly limits what they can do.',
  alerts: "Microsoft's own security alerts, for things it has seen happen in this tenant that need looking at.",
  mfa: 'Without a second sign-in step (an app or code), a stolen password is enough to get into an account. It stops most account takeovers.',
  adminMfa: 'Admin accounts can change everything, so they need the second sign-in step most of all.',
  admins: 'Every full admin account is a way to take over everything, so there should be few. A spare one means nobody is locked out if the main one stops working.',
  legacy: 'Old apps that only send a password skip the second sign-in step, so leaving them allowed undoes it.',
  smtpAuth: 'This old way of sending email needs only a password, so a stolen password can be used to send email as you.',
  audit: 'A record of mailbox activity shows what happened if an account is broken into.',
  mail: 'SPF, DKIM and DMARC make it harder for others to send email pretending to be you, and help your own email stay out of junk folders.',
  forwarding: 'A mailbox that quietly sends copies of email to an outside address is a common sign of a hacked account, and leaks company email.',
  licences: 'Licences on switched-off accounts are still paid for.',
  score: 'Microsoft’s own measure of how well the account is protected. Higher is better.',
  adminsSeparate: 'If an admin reads email with their admin account, one phishing email can hand over admin rights. A separate admin account keeps the two apart.',
  staleUsers: 'Accounts nobody uses can be broken into without anyone noticing.',
  staleGuests: 'Outside people who no longer need access can still open shared files and Teams.',
  appConsent: 'If staff can approve outside apps themselves, one phishing email can give an app access to company mail and files.',
  guestInvites: 'If guests can invite other guests, outsiders can bring in more outsiders.',
  dmarc: 'Unless DMARC is set to quarantine or reject, email pretending to be from you can still be delivered.',
  unifiedAudit: 'A record of activity across Microsoft 365 shows what happened after a problem.',
};

const STATUS = {
  accepted: ['Agreed exception', 'accepted'],
  ok: ['In place', 'ok'],
  warn: ['Worth improving', 'warn'],
  bad: ['Needs attention', 'bad'],
  unknown: ['Not checked', 'unknown'],
};

// Money as the client reads it.
const moneyIn = (n, currency = '£') => `${currency}${(Math.round(n * 100) / 100).toFixed(2)}`;

// Dated things coming up, in the client's words, within the next two months.
function comingForClient(s, now) {
  const D = 864e5;
  const out = [];
  for (const x of s.comingUp || []) {
    if (x.kind === 'card' && x.at < now + 60 * D && x.at > now - 30 * D) out.push({ at: x.at, text: x.before ? `The card paying for Microsoft 365 (${x.card}) expires before ${x.before.name} renews on ${date(x.before.at)}. Please update it so the payment doesn't fail.` : `The card paying for Microsoft 365 (${x.card}) expires. Please update it.` });
    if (x.kind === 'domain' && x.at < now + 60 * D && x.at > now - 30 * D) out.push({ at: x.at, text: `${x.text.replace(/ has to be renewed.*/, '')} has to be renewed by ${date(x.at)}, or its email and website stop.` });
    if (x.kind === 'app' && x.at < now + 30 * D && x.at > now - 30 * D) out.push({ at: x.at, text: `${x.text.split(':')[0]} needs a new sign-in key by ${date(x.at)} to keep working. We'll take care of it.` });
  }
  return out.sort((a, b) => a.at - b.at);
}

/**
 * @param {{tenantName, createdAt, summary}} meta
 * @param {{by?, logo?, accepted?, leaveOut?, prices?, currency?, month?: {label, since, groups, count}}} opts
 *   month: for the monthly summary, what changed over the month (from comparing reports).
 */
function renderClient(meta, { by = '', logo = '', accepted = {}, leaveOut = {}, prices = {}, currency = '£', month = null, now = Date.now() } = {}) {
  const s = meta.summary || {};
  // A check agreed as an exception shows as that, with the reason, instead of a problem.
  const checks = (Array.isArray(s.baseline) ? s.baseline : []).map((c) => (accepted[c.id] && c.status !== 'ok' ? { ...c, status: 'accepted', note: accepted[c.id].note } : c));
  const counts = { ok: 0, warn: 0, bad: 0, accepted: 0 };
  for (const c of checks) if (counts[c.status] != null) counts[c.status]++;
  const history = (s.scoreHistory || []).map(([at, pct]) => ({ at, pct }));
  // Free and nonprofit licences are listed, but not counted as money to save.
  const lic = (s.licenceUse || []).filter((l) => l.total > 0).map((l) => ({ ...l, counted: !leftOut(l, leaveOut) }));
  const spare = lic.filter((l) => l.counted).reduce((n, l) => n + l.spare, 0);
  const onBlocked = lic.filter((l) => l.counted).reduce((n, l) => n + l.blocked, 0);
  const groups = month ? month.groups || [] : Array.isArray(s.changeGroups) ? s.changeGroups : [];
  const changesSince = month ? month.since : s.changesSince;
  const changeCount = month ? month.count : s.changes;
  // Costs, where a price is set for the licence.
  const priced = lic.some((l) => l.counted && prices[l.name]);
  const monthly = lic.filter((l) => l.counted).reduce((n, l) => n + l.total * (prices[l.name] || 0), 0);
  const saving = lic.filter((l) => l.counted).reduce((n, l) => n + (l.spare + l.blocked) * (prices[l.name] || 0), 0);
  const coming = comingForClient(s, now);
  // Things for the client to decide.
  const decide = [];
  const loweredFor = (name) => (s.comingUp || []).find((x) => x.kind === 'seats' && x.licence === name && x.lowered != null && x.lowered >= x.spare);
  for (const l of lic.filter((x) => x.counted && x.spare > 0 && loweredFor(x.name))) {
    const x = loweredFor(l.name);
    coming.push({ at: x.at, text: `${l.spare} unused ${l.name} licence${l.spare === 1 ? ' is' : 's are'} removed when it renews on ${date(x.at)}${prices[l.name] ? `, saving ${moneyIn(l.spare * prices[l.name], currency)} a month` : ''}.` });
  }
  for (const l of lic.filter((x) => x.counted && x.spare > 0 && !loweredFor(x.name))) decide.push(`${l.spare} ${l.name} licence${l.spare === 1 ? ' is' : 's are'} paid for but not used${prices[l.name] ? ` (${moneyIn(l.spare * prices[l.name], currency)} a month)` : ''}. Shall we reduce ${l.spare === 1 ? 'it' : 'them'} at the next renewal?`);
  for (const x of (s.billing && s.billing.autoRenewOff) || []) decide.push(`${x.name} is set not to renew and ends on ${date(x.at)}. Is that intended?`);
  coming.sort((a, b) => a.at - b.at);
  const toFix = checks.filter((c) => c.status === 'bad');
  if (toFix.length) decide.push(`${toFix.length} security check${toFix.length === 1 ? ' needs' : 's need'} attention (below). We'd like to fix ${toFix.length === 1 ? 'it' : 'them'}; some may change how people sign in.`);
  const renew = [s.renewal, s.trial].filter(Boolean);

  const intro = [];
  if (s.score) intro.push(`Microsoft Secure Score is <b>${s.score.pct}%</b>.`);
  if (checks.length) {
    intro.push(
      counts.bad || counts.warn
        ? `${counts.ok} of ${checks.length} security checks are in place; ${[counts.bad && `${counts.bad} need${counts.bad === 1 ? 's' : ''} attention`, counts.warn && `${counts.warn} could be improved`].filter(Boolean).join(' and ')}.`
        : `All ${counts.ok} security checks that could be read are in place.`
    );
    if (counts.accepted) intro.push(`${counts.accepted} ${counts.accepted === 1 ? 'is an agreed exception' : 'are agreed exceptions'}.`
    );
  }
  if (s.users != null) intro.push(`${plural(s.users, 'user')}${s.mailboxes != null ? ` and ${plural(s.mailboxes, 'mailbox', 'mailboxes')}` : ''}.`);

  return `<!doctype html><html lang="en"><head><meta charset="utf-8" /><title>${esc(meta.tenantName)} – Microsoft 365 summary</title>
<style>
@page{size:A4;margin:16mm 15mm}
:root{--text:#1f2428;--mute:#5d646b;--line:#d6dadd;--acc:#3f5f7a;--good:#3f7a5c;--warn:#8a6d2c;--bad:#a4473f}
*{box-sizing:border-box}
body{margin:0;font:10.5pt/1.5 "Segoe UI",system-ui,-apple-system,sans-serif;color:var(--text);background:#fff}
header{border-bottom:2px solid var(--text);padding-bottom:8px;margin-bottom:16px}
h1{font-size:20pt;font-weight:600;margin:0;letter-spacing:-.01em}
header p{margin:2px 0 0;color:var(--mute)}
h2{font-size:12.5pt;font-weight:600;margin:22px 0 8px;break-after:avoid}
.lead{font-size:11.5pt;margin:0 0 4px}
table{width:100%;border-collapse:collapse;break-inside:auto}
tr{break-inside:avoid}
th{text-align:left;font-weight:600;color:var(--mute);font-size:9pt;border-bottom:1px solid var(--line);padding:4px 8px 4px 0}
td{border-bottom:1px solid var(--line);padding:6px 8px 6px 0;vertical-align:top}
td.n,th.n{text-align:right;font-variant-numeric:tabular-nums}
.st{white-space:nowrap;font-weight:600}
.st i{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:6px;vertical-align:1px;background:#9aa1a7}
.st.ok{color:var(--good)}.st.ok i{background:var(--good)}
.st.warn{color:var(--warn)}.st.warn i{background:var(--warn)}
.st.bad{color:var(--bad)}.st.bad i{background:var(--bad)}
.st.unknown{color:var(--mute)}
.st.accepted{color:var(--mute)}.st.accepted i{background:transparent;box-shadow:inset 0 0 0 1.5px var(--mute)}
header{display:flex;justify-content:space-between;align-items:flex-end;gap:16px}
header img{max-height:48px;max-width:180px;object-fit:contain}
.why{color:var(--mute);font-size:9.5pt}
.d{font-size:9.5pt;margin-top:2px}
.score-chart{margin:8px 0 0}.score-chart svg{width:100%;height:auto;display:block}
.score-chart .grid{stroke:var(--line)}.score-chart .line{fill:none;stroke:var(--acc);stroke-width:2}
.score-chart .dot{fill:var(--acc)}.score-chart text{fill:var(--mute);font-size:11px}
.score-chart figcaption{color:var(--mute);font-size:9pt}
ul{margin:4px 0 0;padding-left:18px}
.chg{break-inside:avoid;margin-bottom:8px}
.chg b{font-weight:600}
footer{margin-top:24px;padding-top:6px;border-top:1px solid var(--line);color:var(--mute);font-size:8.5pt}
</style></head><body>
<header><div><h1>${esc(meta.tenantName)}</h1><p>${month ? `Monthly Microsoft 365 summary, ${esc(month.label)}` : `Microsoft 365 summary, ${esc(date(meta.createdAt))}`}${by ? `. Prepared by ${esc(by)}` : ''}</p></div>${/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(logo) ? `<img src="${logo}" alt="${esc(by)}" />` : ''}</header>
${intro.length ? `<p class="lead">${intro.join(' ')}${priced ? ` Your Microsoft 365 licences cost about <b>${esc(moneyIn(monthly, currency))}</b> a month.` : ''}</p>` : ''}
${decide.length ? `<h2>For you to decide</h2><ul>${decide.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
${coming.length ? `<h2>Coming up</h2><ul>${coming.map((x) => `<li>${esc(x.text)}</li>`).join('')}</ul>` : ''}
${
  history.length >= 2
    ? `<h2>Secure Score over time</h2>${scoreChart(history)}`
    : ''
}
${
  checks.length
    ? `<h2>Security checks</h2><table><thead><tr><th style="width:34%">Check</th><th style="width:18%">Result</th><th>Why it matters</th></tr></thead><tbody>${checks
        .map((c) => {
          const [label, cls] = STATUS[c.status] || STATUS.unknown;
          const detail = c.status === 'bad' || c.status === 'warn' ? `<div class="d">${esc(c.detail || '')}</div>` : c.status === 'accepted' && c.note ? `<div class="d">Agreed: ${esc(c.note)}</div>` : '';
          return `<tr><td>${esc(c.label)}</td><td><span class="st ${cls}"><i></i>${label}</span></td><td><span class="why">${esc(WHY[c.id] || '')}</span>${detail}</td></tr>`;
        })
        .join('')}</tbody></table>`
    : '<p>This report was made before security checks were added. Run the report again for them.</p>'
}
${
  lic.length
    ? `<h2>Licences</h2>${spare || onBlocked ? `<p>${[spare && `${spare} paid licence${spare === 1 ? ' is' : 's are'} not assigned to anyone`, onBlocked && `${onBlocked} ${onBlocked === 1 ? 'is' : 'are'} on accounts that are switched off`].filter(Boolean).join('; ')}. These could be removed to save money.</p>` : ''}
      <table><thead><tr><th>Licence</th><th class="n">Owned</th><th class="n">In use</th><th class="n">Spare</th><th class="n">On switched-off accounts</th>${priced ? '<th class="n">A month</th>' : ''}</tr></thead><tbody>${lic
        .map((l) => `<tr><td>${esc(l.name)}${l.counted ? '' : ` <span class="why">(${esc(leftOutWhy(l).toLowerCase())})</span>`}</td><td class="n">${l.total}</td><td class="n">${l.used}</td><td class="n">${l.counted ? l.spare || '' : ''}</td><td class="n">${l.counted ? l.blocked || '' : ''}</td>${priced ? `<td class="n">${l.counted && prices[l.name] ? esc(moneyIn(l.total * prices[l.name], currency)) : ''}</td>` : ''}</tr>`)
        .join('')}</tbody></table>
      ${priced && saving ? `<p>Removing the spare licences and those on switched-off accounts would save about <b>${esc(moneyIn(saving, currency))}</b> a month.</p>` : ''}
      ${renew.length ? `<p class="why">${renew.map((r) => `${esc(r.name)} ${r.trial ? 'trial ends' : 'renews'} on ${esc(date(r.at))}.`).join(' ')}</p>` : ''}`
    : ''
}
${
  groups.length
    ? `<h2>What changed since ${esc(date(changesSince))}</h2>${groups
        .map((g) => `<div class="chg"><b>${esc(g.title)}</b> (${g.n})<ul>${g.items.map((i) => `<li>${esc(i)}</li>`).join('')}${g.n > g.items.length ? `<li class="why">and ${g.n - g.items.length} more</li>` : ''}</ul></div>`)
        .join('')}`
    : changeCount === 0 && changesSince
      ? `<h2>What changed</h2><p>Nothing changed since ${esc(date(changesSince))}.</p>`
      : ''
}
<footer>Made from a report of the Microsoft 365 account on ${esc(date(meta.createdAt))}. Figures are as Microsoft reported them that day.</footer>
</body></html>`;
}

module.exports = { renderClient, WHY };
