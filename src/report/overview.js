'use strict';
// The Overview page as a PDF for inside the business (A4, landscape): what needs changing in
// each client's tenant, from each tenant's newest report. Built from the summaries kept with
// the reports, so nothing is signed in to.

const { esc, date } = require('./render');
const { CHECKS } = require('./baseline');
const { leftOut, leftOutWhy } = require('./skus');
const { plural } = require('../words');

const SHORT = {
  compromised: 'Hacked',
  alerts: 'Alerts',
  mfa: 'MFA',
  adminMfa: 'Admin MFA',
  legacy: 'Old sign-ins',
  admins: 'Global admins',
  adminsSeparate: 'Admin accounts',
  staleUsers: 'Unused accounts',
  staleGuests: 'Unused guests',
  appConsent: 'App approval',
  guestInvites: 'Guest invites',
  smtpAuth: 'SMTP AUTH',
  mail: 'SPF / DKIM / DMARC',
  dmarc: 'DMARC enforced',
  forwarding: 'Forwarding',
  audit: 'Mailbox audit',
  unifiedAudit: 'Audit log',
  licences: 'Blocked users',
  score: 'Secure Score',
};
const WORD = { ok: 'Fine', warn: 'Could be better', bad: 'Needs fixing', unknown: 'Not known', accepted: 'Accepted' };
const MARK = { ok: '✓', warn: '!', bad: '✕', unknown: '?', accepted: '–' };
const DAY = 864e5;

// A tenant's baseline with its accepted checks marked as such.
function withAccepted(baseline, accepted = {}) {
  return (baseline || []).map((b) => (accepted[b.id] && b.status !== 'ok' ? { ...b, was: b.status, status: 'accepted', note: accepted[b.id].note } : b));
}
const problems = (list) => list.filter((b) => b.status === 'bad' || b.status === 'warn');

function money(n, cur) {
  return `${cur}${n.toLocaleString('en-GB', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
}

/**
 * @param {Array<{name, meta, prev?, accepted?}>} tenants  every saved tenant: its newest report (or null), an older one to compare with, accepted checks
 * @param {{now?, jobTitle?, prices?, currency?, by?}} opts
 */
function renderOverviewReport(tenants, { now = Date.now(), jobTitle = () => '', prices = {}, currency = '£', by = '', leaveOut = {} } = {}) {
  const counted = (l) => !leftOut(l, leaveOut);
  const rows = tenants
    .filter((t) => t.meta && Array.isArray(t.meta.summary && t.meta.summary.baseline))
    .map((t) => ({ ...t, base: withAccepted(t.meta.summary.baseline, t.accepted) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const without = tenants.filter((t) => !rows.some((r) => r.name === t.name && r.meta === t.meta)).sort((a, b) => a.name.localeCompare(b.name));
  const ids = CHECKS.map((c) => c.id).filter((id) => rows.some((r) => r.base.some((b) => b.id === id)));
  const status = (r, id) => r.base.find((b) => b.id === id) || { status: 'unknown' };
  const fixes = rows.reduce((n, r) => n + r.base.filter((b) => b.status === 'bad').length, 0);
  const improves = rows.reduce((n, r) => n + r.base.filter((b) => b.status === 'warn').length, 0);
  const withBad = rows.filter((r) => r.base.some((b) => b.status === 'bad')).length;
  const accepted = rows.flatMap((r) => r.base.filter((b) => b.status === 'accepted').map((b) => ({ ...b, tenant: r.name })));

  // Progress: problems now against the report from 3 weeks or more before, for tenants that have one.
  const compared = rows.filter((r) => r.prev && Array.isArray(r.prev.summary && r.prev.summary.baseline));
  const progress = compared.map((r) => {
    const before = problems(withAccepted(r.prev.summary.baseline, r.accepted)).filter((b) => ids.includes(b.id) && r.base.some((x) => x.id === b.id));
    const after = problems(r.base);
    const beforeIds = new Set(before.map((b) => b.id));
    const afterIds = new Set(after.map((b) => b.id));
    return { name: r.name, since: r.prev.createdAt, before: before.length, after: after.length, fixed: before.filter((b) => !afterIds.has(b.id)).map((b) => b.label), new: after.filter((b) => !beforeIds.has(b.id)).map((b) => b.label) };
  });
  const fixedTotal = progress.reduce((n, p) => n + p.fixed.length, 0);
  const newTotal = progress.reduce((n, p) => n + p.new.length, 0);

  const byCheck = CHECKS.filter((c) => ids.includes(c.id))
    .map((c) => ({ ...c, bad: rows.filter((r) => status(r, c.id).status === 'bad').length, warn: rows.filter((r) => status(r, c.id).status === 'warn').length }))
    .filter((c) => c.bad || c.warn)
    .sort((a, b) => b.bad - a.bad || b.warn - a.warn);

  // Licences not used, and what they cost a month where a price is set.
  const lic = [];
  // Free and nonprofit licences are listed too, but not added up.
  for (const t of tenants) if (t.meta) for (const l of t.meta.summary.licenceUse || []) if (l.spare > 0 || l.blocked > 0) lic.push({ ...l, tenant: t.name, counted: counted(l), price: counted(l) ? prices[l.name] || 0 : 0 });
  lic.sort((a, b) => a.tenant.localeCompare(b.tenant) || Number(b.counted) - Number(a.counted) || a.name.localeCompare(b.name));
  const paidLic = lic.filter((l) => l.counted);
  const spare = paidLic.reduce((n, l) => n + l.spare, 0);
  const blocked = paidLic.reduce((n, l) => n + l.blocked, 0);
  const priced = paidLic.some((l) => l.price);
  const waste = paidLic.reduce((n, l) => n + (l.spare + l.blocked) * l.price, 0);

  const urgent = rows.flatMap((r) => (r.meta.summary.urgent || []).map((u) => ({ tenant: r.name, text: u, at: r.meta.createdAt })));
  const soon = tenants
    .filter((t) => t.meta)
    .flatMap((t) => (t.meta.summary.renewals || []).map((x) => ({ ...x, tenant: t.name })))
    .filter((x) => x.at <= now + 60 * DAY)
    .sort((a, b) => a.at - b.at);
  const full = tenants.filter((t) => t.meta).flatMap((t) => (t.meta.summary.mailboxFull || []).filter((m) => m.pct >= 90).map((m) => ({ ...m, tenant: t.name })));
  const old = rows.filter((r) => now - r.meta.createdAt > 30 * DAY);

  const cell = (r, id) => {
    // A check that doesn't apply to this tenant (its licences don't include what it needs).
    if (!r.base.some((b) => b.id === id)) return '<td class="c"></td>';
    const v = status(r, id);
    return `<td class="c"><span class="m ${esc(v.status)}">${MARK[v.status] || '?'}</span></td>`;
  };

  const todo = rows
    .map((r) => {
      const items = problems(r.base).sort((a, b) => (a.status === 'bad' ? 0 : 1) - (b.status === 'bad' ? 0 : 1));
      const l = (r.meta.summary.licenceUse || []).filter((x) => x.spare > 0 && counted(x));
      if (!items.length && !l.length) return '';
      return `<section class="tenant"><h3>${esc(r.name)} <span class="when">report ${esc(date(r.meta.createdAt))}</span></h3><table class="todo"><tbody>${items
        .map((b) => {
          const job = b.fix ? jobTitle(b.fix.task) : '';
          return `<tr><td class="st"><span class="m ${esc(b.status)}">${MARK[b.status]}</span>${esc(WORD[b.status])}</td><td class="what"><b>${esc(b.label)}</b><div>${esc(b.detail || '')}</div></td><td class="how">${job ? `TenantHop job: ${esc(job)}` : ''}</td></tr>`;
        })
        .join('')}${l
        .map((x) => {
          const p = prices[x.name];
          return `<tr><td class="st"><span class="m warn">${esc(currency)}</span>Licences</td><td class="what"><b>${esc(x.name)}</b><div>${x.spare} of ${x.total} not assigned to anyone${p ? `: ${money(x.spare * p, currency)} a month` : ''}.</div></td><td class="how"></td></tr>`;
        })
        .join('')}</tbody></table></section>`;
    })
    .filter(Boolean)
    .join('');

  const stat = (n, label, cls = '') => `<div class="${cls}"><b>${n}</b><span>${label}</span></div>`;

  return `<!doctype html><html lang="en"><head><meta charset="utf-8" /><title>Client security overview ${esc(date(now))}</title>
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
.stats{display:flex;gap:28px;margin:4px 0 6px;flex-wrap:wrap}
.stats div b{display:block;font-size:18pt;font-weight:600;line-height:1.1}
.stats div span{color:var(--mute)}
.stats .good b{color:var(--good)}.stats .bad b{color:var(--bad)}
table{width:100%;border-collapse:collapse}
tr{break-inside:avoid}
th{text-align:left;font-weight:600;color:var(--mute);font-size:8pt;border-bottom:1px solid var(--line);padding:4px 4px 4px 0;vertical-align:bottom}
td{border-bottom:1px solid var(--line);padding:4px 4px 4px 0;vertical-align:top}
th.c,td.c{text-align:center;padding-right:0}
th.c{width:46px;line-height:1.2}
td.n,th.n{text-align:right;font-variant-numeric:tabular-nums}
.m{display:inline-block;width:15px;height:15px;line-height:15px;border-radius:50%;text-align:center;font-size:9px;font-weight:700;color:#fff;background:#9aa1a7}
.m.ok{background:var(--good)}.m.warn{background:var(--warn)}.m.bad{background:var(--bad)}
.m.unknown,.m.accepted{background:#fff;color:var(--mute);box-shadow:inset 0 0 0 1.2px var(--mute)}
.legend{color:var(--mute);font-size:8.5pt;margin:6px 0 0;display:flex;gap:16px;flex-wrap:wrap}
.legend .m{margin-right:4px}
.urgent{border:1.5px solid var(--bad);border-radius:6px;padding:8px 12px;margin:10px 0}
.urgent h2{margin:0 0 4px;color:var(--bad)}
.urgent ul{margin:0;padding-left:18px}
.tenant{break-inside:avoid;margin:12px 0 0}
.todo td.st{width:130px;white-space:nowrap;font-weight:600}
.todo td.st .m{margin-right:6px}
.todo td.what div{color:var(--mute)}
.todo td.how{width:230px;color:var(--mute);font-size:8.5pt}
.common td:first-child{width:45%}
.note{color:var(--mute)}
.cols{display:grid;grid-template-columns:1fr 1fr;gap:24px}
.page{break-before:page}
.prog th:nth-child(5),.prog th:nth-child(6){width:28%;padding-left:12px}.prog td:nth-child(5),.prog td:nth-child(6){padding-left:12px}
.ok-t{color:var(--good)}.bad-t{color:var(--bad)}
footer{margin-top:18px;padding-top:4px;border-top:1px solid var(--line);color:var(--mute);font-size:8pt}
</style></head><body>
<header><h1>Client security overview</h1><p>${esc(date(now))}${by ? `, ${esc(by)}` : ''}. From each client's newest Microsoft 365 report.</p></header>

<div class="stats">
  ${stat(rows.length, 'clients checked')}
  ${stat(withBad, 'with something to fix', withBad ? 'bad' : '')}
  ${stat(fixes, 'things to fix')}
  ${stat(improves, 'could be better')}
  ${compared.length ? stat(fixedTotal, `fixed since ${compared.length === 1 ? 'the report before' : 'earlier reports'}`, fixedTotal ? 'good' : '') : ''}
  ${paidLic.length ? stat(priced ? money(waste, currency) : spare + blocked, priced ? 'a month on unused licences' : 'paid licences unused') : ''}
</div>

${
  urgent.length
    ? `<div class="urgent"><h2>Look at these today</h2><ul>${urgent.map((u) => `<li><b>${esc(u.tenant)}</b>: ${esc(u.text)} <span class="note">(report ${esc(date(u.at))})</span></li>`).join('')}</ul><p class="note">Changes like these are often a sign that someone else got into an account. Check each was meant to happen.</p></div>`
    : ''
}

${
  byCheck.length
    ? `<h2>Most common problems</h2><table class="common"><thead><tr><th>Check</th><th class="n">Needs fixing</th><th class="n">Could be better</th><th class="n">Out of</th></tr></thead><tbody>${byCheck
        .map((c) => `<tr><td>${esc(c.label)}</td><td class="n">${c.bad || ''}</td><td class="n">${c.warn || ''}</td><td class="n">${rows.length}</td></tr>`)
        .join('')}</tbody></table>`
    : rows.length
      ? '<p>Every check that could be read is fine (or accepted) for every client.</p>'
      : ''
}

${
  rows.length
    ? `<h2>All clients</h2><table><thead><tr><th>Client</th>${ids.map((id) => `<th class="c">${esc(SHORT[id] || id)}</th>`).join('')}<th class="n">Report</th></tr></thead><tbody>${rows
        .map((r) => `<tr><td>${esc(r.name)}</td>${ids.map((id) => cell(r, id)).join('')}<td class="n">${esc(date(r.meta.createdAt))}</td></tr>`)
        .join('')}</tbody></table>
      <p class="legend"><span><span class="m ok">${MARK.ok}</span>Fine</span><span><span class="m warn">${MARK.warn}</span>Could be better</span><span><span class="m bad">${MARK.bad}</span>Needs fixing</span><span><span class="m accepted">${MARK.accepted}</span>Accepted exception</span><span><span class="m unknown">${MARK.unknown}</span>Not known (no permission, or the tenant doesn't have that part)</span></p>`
    : '<p>No client has a report with security checks yet.</p>'
}

${
  progress.some((p) => p.fixed.length || p.new.length)
    ? `<h2>Since earlier reports</h2><p class="note">${fixedTotal} fixed, ${newTotal} new, comparing each client's newest report with one from 3 or more weeks before it.</p><table class="prog"><thead><tr><th>Client</th><th>Compared with</th><th class="n">Problems then</th><th class="n">Now</th><th>Fixed</th><th>New</th></tr></thead><tbody>${progress
        .filter((p) => p.fixed.length || p.new.length)
        .map((p) => `<tr><td>${esc(p.name)}</td><td>${esc(date(p.since))}</td><td class="n">${p.before}</td><td class="n">${p.after}</td><td class="ok-t">${esc(p.fixed.join(', '))}</td><td class="bad-t">${esc(p.new.join(', '))}</td></tr>`)
        .join('')}</tbody></table>`
    : ''
}

${todo ? `<h2 class="page">What needs changing, by client</h2>${todo}` : ''}

${
  lic.length
    ? `<h2>Licences</h2><p>${paidLic.length ? `${[spare && `${spare} paid licence${spare === 1 ? ' is' : 's are'} not assigned to anyone`, blocked && `${blocked} ${blocked === 1 ? 'is' : 'are'} on blocked users`].filter(Boolean).join('; ')}${priced ? `: ${money(waste, currency)} a month, ${money(waste * 12, currency)} a year, where prices are set` : ''}.` : 'Every paid licence is in use.'}${lic.length > paidLic.length ? ' Free and nonprofit licences are listed but not added up.' : ''}</p>
      <table><thead><tr><th>Client</th><th>Licence</th><th class="n">Owned</th><th class="n">In use</th><th class="n">Not assigned</th><th class="n">On blocked users</th>${priced ? '<th class="n">Cost a month</th>' : ''}</tr></thead><tbody>${lic
        .map((l) => `<tr${l.counted ? '' : ' class="note"'}><td>${esc(l.tenant)}</td><td>${esc(l.name)}${l.counted ? '' : ` (${esc(leftOutWhy(l).toLowerCase())}, not counted)`}</td><td class="n">${l.total}</td><td class="n">${l.used}</td><td class="n">${l.spare || ''}</td><td class="n">${l.blocked || ''}</td>${priced ? `<td class="n">${l.price ? money((l.spare + l.blocked) * l.price, currency) : ''}</td>` : ''}</tr>`)
        .join('')}</tbody></table>`
    : ''
}

${
  soon.length || full.length
    ? `<div class="cols">${
        soon.length
          ? `<div><h2>Renewals and trials in the next 60 days</h2><table><thead><tr><th>Date</th><th>Client</th><th>Licence</th></tr></thead><tbody>${soon
              .map((x) => `<tr><td>${esc(date(x.at))}</td><td>${esc(x.tenant)}</td><td>${esc(x.name)}${x.total ? ` <span class="note">${plural(x.total, 'seat')}</span>` : ''}${x.trial ? ' (trial ends)' : ''}${x.state === 'expired' ? ' <span class="bad-t">expired</span>' : x.state === 'lapsing' ? ' <span class="bad-t">not renewed</span>' : x.autoRenew === false ? ' <span class="bad-t">ends, auto-renew off</span>' : ''}</td></tr>`)
              .join('')}</tbody></table></div>`
          : '<div></div>'
      }${
        full.length
          ? `<div><h2>Mailboxes 90% full or more</h2><table><thead><tr><th>Client</th><th>Mailbox</th><th class="n">Full</th></tr></thead><tbody>${full
              .map((m) => `<tr><td>${esc(m.tenant)}</td><td>${esc(m.name)} <span class="note">${esc(m.address)}</span></td><td class="n">${m.pct}%</td></tr>`)
              .join('')}</tbody></table></div>`
          : ''
      }</div>`
    : ''
}

${
  accepted.length
    ? `<h2>Accepted exceptions</h2><table><thead><tr><th>Client</th><th>Check</th><th>Why</th></tr></thead><tbody>${accepted
        .map((a) => `<tr><td>${esc(a.tenant)}</td><td>${esc(a.label)}</td><td>${esc(a.note || '')}</td></tr>`)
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

// ---- the Overview as a spreadsheet (CSV, opens in Excel): one tab's worth at a time
const cellOf = (v) => {
  const t = v == null ? '' : String(v);
  // Quoted, and a leading = + - @ made harmless so Excel never runs it as a formula.
  return `"${(/^[=+\-@\t\r]/.test(t) ? `'${t}` : t).replace(/"/g, '""')}"`;
};
const day = (ms) => (ms ? new Date(ms).toISOString().slice(0, 10) : '');

/**
 * @param tenants  as for renderOverviewReport
 * @param kind     'security' | 'licences' | 'renewals' | 'changes'
 */
// What happens on a renewal row's date.
function renewWord(x) {
  if (x.state === 'expired') return 'Expired';
  if (x.state === 'lapsing') return 'Not renewed';
  if (x.trial) return 'Trial ends';
  if (x.autoRenew === false) return 'Ends';
  if (x.autoRenew === true) return 'Renews';
  return 'Renews or ends';
}

// Who's billed for a renewal row, and their cards (type and last 4 digits), from the billing summary.
function payer(x, billing) {
  const p = x.billedTo && billing && Array.isArray(billing.profiles) ? billing.profiles.find((y) => y.name === x.billedTo) : null;
  if (!p) return { to: '', cards: '' };
  return { to: p.billTo || p.name, cards: (p.cards || []).filter((c) => c.last4).map((c) => `${c.brand || 'Card'} ending ${c.last4}`).join(', ') };
}

function overviewCsv(tenants, kind, { now = Date.now(), prices = {}, leaveOut = {} } = {}) {
  const rows = [];
  const withMeta = tenants.filter((t) => t.meta).sort((a, b) => a.name.localeCompare(b.name));
  if (kind === 'security') {
    const ids = CHECKS.map((c) => c.id);
    rows.push(['Tenant', 'Report date', 'Days old', 'Secure Score %', ...CHECKS.map((c) => c.label), 'Changes to check today']);
    for (const t of tenants.slice().sort((a, b) => a.name.localeCompare(b.name))) {
      const s = (t.meta && t.meta.summary) || {};
      const base = withAccepted(s.baseline, t.accepted);
      rows.push([
        t.name,
        t.meta ? day(t.meta.createdAt) : 'No report',
        t.meta ? Math.floor((now - t.meta.createdAt) / DAY) : '',
        s.score ? s.score.pct : '',
        ...ids.map((id) => {
          const b = base.find((x) => x.id === id);
          return b ? WORD[b.status] || b.status : '';
        }),
        (s.urgent || []).length || '',
      ]);
    }
  } else if (kind === 'licences') {
    rows.push(['Tenant', 'Licence', 'Owned', 'In use', 'Not assigned', 'On blocked users', 'Counted', 'Price a month', 'Unused a month']);
    for (const t of withMeta)
      for (const l of t.meta.summary.licenceUse || []) {
        const counted = !leftOut(l, leaveOut);
        const p = counted ? prices[l.name] || 0 : 0;
        rows.push([t.name, l.name, l.total, l.used, l.spare, l.blocked, counted ? 'Yes' : leftOutWhy(l), p || '', p ? Math.round((l.spare + l.blocked) * p * 100) / 100 : '']);
      }
  } else if (kind === 'renewals') {
    rows.push(['Tenant', 'Licence', 'Date', 'Seats', 'What happens', 'Auto-renew', 'Billed to', 'Card']);
    const list = withMeta.flatMap((t) => (t.meta.summary.renewals || []).map((x) => ({ ...x, tenant: t.name, billing: t.meta.summary.billing }))).sort((a, b) => a.at - b.at);
    for (const x of list) {
      const p = payer(x, x.billing);
      rows.push([x.tenant, x.name, day(x.at), x.total || '', renewWord(x), x.autoRenew === true ? 'On' : x.autoRenew === false ? 'Off' : 'Not known', p.to, p.cards]);
    }
  } else if (kind === 'changes') {
    rows.push(['Tenant', 'Since', 'Report date', 'What', 'Change']);
    for (const t of withMeta) {
      const s = t.meta.summary;
      for (const u of s.urgent || []) rows.push([t.name, day(s.changesSince), day(t.meta.createdAt), 'Look at this today', u]);
      for (const g of s.changeGroups || []) {
        for (const i of g.items) rows.push([t.name, day(s.changesSince), day(t.meta.createdAt), g.title, i]);
        if (g.n > g.items.length) rows.push([t.name, day(s.changesSince), day(t.meta.createdAt), g.title, `and ${g.n - g.items.length} more (see the report)`]);
      }
    }
  } else if (kind === 'comingup') {
    rows.push(['Tenant', 'What', 'Date', 'Kind']);
    const KIND = { card: 'Card', app: 'App sign-in', domain: 'Domain name', seats: 'Unused seats' };
    const list = withMeta.flatMap((t) => (t.meta.summary.comingUp || []).map((x) => ({ ...x, tenant: t.name }))).filter((x) => x.at > now - 60 * 864e5 && x.at < now + 90 * 864e5).sort((a, b) => a.at - b.at);
    for (const x of list) rows.push([x.tenant, x.text, day(x.at), KIND[x.kind] || x.kind]);
  } else if (kind === 'billing') {
    rows.push(['Tenant', 'Billed to', 'Email', 'Cards', 'Active subscriptions', 'Auto-renew off', 'Note']);
    for (const t of withMeta) {
      const b = t.meta.summary.billing;
      if (!b) {
        rows.push([t.name, '', '', '', '', '', 'Run a new report to read billing']);
        continue;
      }
      const ps = b.read && (b.profiles || []).length ? b.profiles : [null];
      for (const p of ps) {
        rows.push([
          t.name,
          p ? p.billTo || p.name : '',
          p ? p.email || '' : '',
          p ? (p.cards || []).filter((c) => c.last4).map((c) => `${c.brand || 'Card'} ending ${c.last4}${c.expires ? ` (expires ${c.expires})` : ''}`).join(', ') : '',
          b.read ? b.active || 0 : '',
          (b.autoRenewOff || []).map((x) => `${x.name}${x.at ? ` ends ${day(x.at)}` : ''}`).join('; '),
          b.why || '',
        ]);
      }
    }
  } else if (kind === 'mailboxes') {
    rows.push(['Tenant', 'Mailbox', 'Address', 'Type', 'Size (GB)', 'Quota (GB)', '% full']);
    const gb = (b) => (b ? Math.round((b / 1024 ** 3) * 10) / 10 : '');
    for (const t of withMeta) for (const m of t.meta.summary.mailboxFull || []) rows.push([t.name, m.name, m.address, m.type || '', gb(m.size), gb(m.quota), m.pct]);
  } else throw new Error('BAD_INPUT');
  return `\uFEFF${rows.map((r) => r.map(cellOf).join(',')).join('\r\n')}\r\n`;
}

module.exports = { renderOverviewReport, overviewCsv, withAccepted, SHORT };
