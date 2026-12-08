'use strict';
// The Overview page as a PDF for inside the business (A4, landscape): what needs changing in
// each customer's tenant, from each tenant's newest report. Built from the summaries kept with
// the reports, so nothing is signed in to.

const { esc, date } = require('./render');
const { CHECKS } = require('./baseline');

const SHORT = { mfa: 'MFA', adminMfa: 'Admin MFA', admins: 'Global admins', legacy: 'Old sign-ins', smtpAuth: 'SMTP AUTH', audit: 'Auditing', mail: 'SPF / DKIM / DMARC', forwarding: 'Forwarding', licences: 'Blocked users', score: 'Secure Score' };
const WORD = { ok: 'Fine', warn: 'Could be better', bad: 'Needs fixing', unknown: 'Not known' };
const MARK = { ok: '✓', warn: '!', bad: '✕', unknown: '?' };
const DAY = 864e5;

/**
 * @param {Array<{name: string, meta: {createdAt, summary}}|{name: string, meta: null}>} tenants  every saved tenant, with its newest report (or null)
 * @param {{now?: number, jobTitle?: (taskId) => string}} opts
 */
function renderOverviewReport(tenants, { now = Date.now(), jobTitle = () => '' } = {}) {
  const withChecks = tenants.filter((t) => t.meta && Array.isArray(t.meta.summary && t.meta.summary.baseline)).sort((a, b) => a.name.localeCompare(b.name));
  const without = tenants.filter((t) => !withChecks.includes(t)).sort((a, b) => a.name.localeCompare(b.name));
  const ids = CHECKS.map((c) => c.id);
  const status = (t, id) => (t.meta.summary.baseline.find((b) => b.id === id) || { status: 'unknown' });
  const count = (st) => withChecks.filter((t) => t.meta.summary.baseline.some((b) => b.status === st)).length;
  const fixes = withChecks.reduce((n, t) => n + t.meta.summary.baseline.filter((b) => b.status === 'bad').length, 0);
  const improves = withChecks.reduce((n, t) => n + t.meta.summary.baseline.filter((b) => b.status === 'warn').length, 0);

  // How many tenants fail each check: the most common problems first.
  const byCheck = CHECKS.map((c) => ({ ...c, bad: withChecks.filter((t) => status(t, c.id).status === 'bad').length, warn: withChecks.filter((t) => status(t, c.id).status === 'warn').length }))
    .filter((c) => c.bad || c.warn)
    .sort((a, b) => b.bad - a.bad || b.warn - a.warn);

  const lic = [];
  for (const t of tenants) if (t.meta) for (const l of t.meta.summary.licenceUse || []) if (l.spare > 0 || l.blocked > 0) lic.push({ ...l, tenant: t.name });
  lic.sort((a, b) => a.tenant.localeCompare(b.tenant) || a.name.localeCompare(b.name));
  const spare = lic.reduce((n, l) => n + l.spare, 0);
  const blocked = lic.reduce((n, l) => n + l.blocked, 0);

  const old = withChecks.filter((t) => now - t.meta.createdAt > 30 * DAY);

  const cell = (t, id) => {
    const v = status(t, id);
    return `<td class="c"><span class="m ${esc(v.status)}" title="${esc(WORD[v.status])}">${MARK[v.status] || '?'}</span></td>`;
  };

  const todo = withChecks
    .map((t) => {
      const items = t.meta.summary.baseline.filter((b) => b.status === 'bad' || b.status === 'warn').sort((a, b) => (a.status === 'bad' ? 0 : 1) - (b.status === 'bad' ? 0 : 1));
      const l = (t.meta.summary.licenceUse || []).filter((x) => x.spare > 0);
      if (!items.length && !l.length) return '';
      return `<section class="tenant"><h3>${esc(t.name)} <span class="when">report ${esc(date(t.meta.createdAt))}</span></h3><table class="todo"><tbody>${items
        .map((b) => {
          const job = b.fix ? jobTitle(b.fix.task) : '';
          return `<tr><td class="st"><span class="m ${esc(b.status)}">${MARK[b.status]}</span>${esc(WORD[b.status])}</td><td class="what"><b>${esc(b.label)}</b><div>${esc(b.detail || '')}</div></td><td class="how">${job ? `TenantHop job: ${esc(job)}` : ''}</td></tr>`;
        })
        .join('')}${l
        .map((x) => `<tr><td class="st"><span class="m warn">£</span>Licences</td><td class="what"><b>${esc(x.name)}</b><div>${x.spare} of ${x.total} not assigned to anyone.</div></td><td class="how"></td></tr>`)
        .join('')}</tbody></table></section>`;
    })
    .filter(Boolean)
    .join('');

  return `<!doctype html><html lang="en"><head><meta charset="utf-8" /><title>Customer security overview ${esc(date(now))}</title>
<style>
@page{size:A4 landscape;margin:12mm 12mm}
:root{--text:#1f2428;--mute:#5d646b;--line:#d6dadd;--good:#3f7a5c;--warn:#8a6d2c;--bad:#a4473f}
*{box-sizing:border-box}
body{margin:0;font:9.5pt/1.45 "Segoe UI",system-ui,-apple-system,sans-serif;color:var(--text);background:#fff}
header{border-bottom:2px solid var(--text);padding-bottom:6px;margin-bottom:12px;display:flex;align-items:baseline;gap:16px}
h1{font-size:18pt;font-weight:600;margin:0}
header p{margin:0;color:var(--mute)}
h2{font-size:12pt;font-weight:600;margin:18px 0 6px;break-after:avoid}
h3{font-size:10.5pt;font-weight:600;margin:0 0 4px;break-after:avoid}
h3 .when{font-weight:400;color:var(--mute);font-size:9pt;margin-left:6px}
.stats{display:flex;gap:28px;margin:4px 0 6px}
.stats div b{display:block;font-size:18pt;font-weight:600;line-height:1.1}
.stats div span{color:var(--mute)}
table{width:100%;border-collapse:collapse}
tr{break-inside:avoid}
th{text-align:left;font-weight:600;color:var(--mute);font-size:8.5pt;border-bottom:1px solid var(--line);padding:4px 6px 4px 0;vertical-align:bottom}
td{border-bottom:1px solid var(--line);padding:4px 6px 4px 0;vertical-align:top}
th.c,td.c{text-align:center;padding-right:0}
td.n,th.n{text-align:right;font-variant-numeric:tabular-nums}
.m{display:inline-block;width:15px;height:15px;line-height:15px;border-radius:50%;text-align:center;font-size:9px;font-weight:700;color:#fff;background:#9aa1a7}
.m.ok{background:var(--good)}.m.warn{background:var(--warn)}.m.bad{background:var(--bad)}
.m.unknown{background:#fff;color:var(--mute);box-shadow:inset 0 0 0 1.2px var(--mute)}
.legend{color:var(--mute);font-size:8.5pt;margin:6px 0 0;display:flex;gap:16px}
.legend .m{margin-right:4px}
.tenant{break-inside:avoid;margin:12px 0 0}
.todo td.st{width:130px;white-space:nowrap;font-weight:600}
.todo td.st .m{margin-right:6px}
.todo td.what div{color:var(--mute)}
.todo td.how{width:230px;color:var(--mute);font-size:8.5pt}
.common td:first-child{width:45%}
.note{color:var(--mute)}
.page{break-before:page}
footer{margin-top:18px;padding-top:4px;border-top:1px solid var(--line);color:var(--mute);font-size:8pt}
</style></head><body>
<header><h1>Customer security overview</h1><p>${esc(date(now))}. From each customer's newest Microsoft 365 report.</p></header>

<div class="stats">
  <div><b>${withChecks.length}</b><span>customers checked</span></div>
  <div><b>${count('bad')}</b><span>with something to fix</span></div>
  <div><b>${fixes}</b><span>things to fix</span></div>
  <div><b>${improves}</b><span>could be better</span></div>
  ${lic.length ? `<div><b>${spare}</b><span>paid licences unused</span></div>` : ''}
</div>

${
  byCheck.length
    ? `<h2>Most common problems</h2><table class="common"><thead><tr><th>Check</th><th class="n">Needs fixing</th><th class="n">Could be better</th><th class="n">Out of</th></tr></thead><tbody>${byCheck
        .map((c) => `<tr><td>${esc(c.label)}</td><td class="n">${c.bad || ''}</td><td class="n">${c.warn || ''}</td><td class="n">${withChecks.length}</td></tr>`)
        .join('')}</tbody></table>`
    : withChecks.length
      ? '<p>Every check that could be read is fine for every customer.</p>'
      : ''
}

${
  withChecks.length
    ? `<h2>All customers</h2><table><thead><tr><th>Customer</th>${ids.map((id) => `<th class="c">${esc(SHORT[id])}</th>`).join('')}<th class="n">Report</th></tr></thead><tbody>${withChecks
        .map((t) => `<tr><td>${esc(t.name)}</td>${ids.map((id) => cell(t, id)).join('')}<td class="n">${esc(date(t.meta.createdAt))}</td></tr>`)
        .join('')}</tbody></table>
      <p class="legend"><span><span class="m ok">${MARK.ok}</span>Fine</span><span><span class="m warn">${MARK.warn}</span>Could be better</span><span><span class="m bad">${MARK.bad}</span>Needs fixing</span><span><span class="m unknown">${MARK.unknown}</span>Not known (no permission, or the customer doesn't have that part)</span></p>`
    : '<p>No customer has a report with security checks yet. Run reports with TenantHop 1.8.0 or later.</p>'
}

${todo ? `<h2 class="page">What needs changing, by customer</h2>${todo}` : ''}

${
  lic.length
    ? `<h2>Licences</h2><p>${[spare && `${spare} paid licence${spare === 1 ? ' is' : 's are'} not assigned to anyone`, blocked && `${blocked} ${blocked === 1 ? 'is' : 'are'} on blocked users`].filter(Boolean).join('; ')}.</p>
      <table><thead><tr><th>Customer</th><th>Licence</th><th class="n">Owned</th><th class="n">In use</th><th class="n">Not assigned</th><th class="n">On blocked users</th></tr></thead><tbody>${lic
        .map((l) => `<tr><td>${esc(l.tenant)}</td><td>${esc(l.name)}</td><td class="n">${l.total}</td><td class="n">${l.used}</td><td class="n">${l.spare || ''}</td><td class="n">${l.blocked || ''}</td></tr>`)
        .join('')}</tbody></table>`
    : ''
}

${
  without.length || old.length
    ? `<h2>Not included or out of date</h2>${without.length ? `<p class="note">No report with security checks: ${without.map((t) => esc(t.name)).join(', ')}.</p>` : ''}${old.length ? `<p class="note">Report more than 30 days old: ${old.map((t) => `${esc(t.name)} (${esc(date(t.meta.createdAt))})`).join(', ')}.</p>` : ''}`
    : ''
}
<footer>Made by TenantHop on ${esc(date(now))}. Microsoft updates Secure Score once a day; other figures are as each report found them.</footer>
</body></html>`;
}

module.exports = { renderOverviewReport };
