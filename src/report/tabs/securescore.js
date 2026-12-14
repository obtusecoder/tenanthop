'use strict';
// The Secure Score tab: every recommendation Microsoft scores for this tenant, what's left to
// do and what's done, with a way to act on each one from TenantHop: its settings page opened in
// the tenant's signed-in tab, or a PowerShell job where TenantHop has one that does it.

const { cell, esc, note, num, table, tag } = require('../html');

const DEFENDER_SCORE = 'https://security.microsoft.com/securescore?viewid=actions';
// Settings pages TenantHop will open in a tenant's tab (the same list is checked again when a link is used).
const MS_HOST = /^https:\/\/([a-z0-9-]+\.)*(microsoft\.com|azure\.com|office\.com|office365\.com|sharepoint\.com|microsoftonline\.com|cloud\.microsoft)(\/|$)/i;

// Recommendations TenantHop's PowerShell jobs can carry out, found by Microsoft's wording.
// The job opens filled in, to check before it runs.
const JOBS = [
  [/legacy authentication/i, { task: 'org-calegacy', values: { state: 'report', exclude: 'yes' } }],
  [/consent.*(app|application)|unreliable applications|unmanaged applications/i, { task: 'org-appconsent', values: { state: 'low' } }],
  [/mailbox audit/i, { task: 'org-mbxaudit', values: {} }],
  [/audit (log|data)|auditing (is|was) (turned on|enabled)|microsoft 365 audit/i, { task: 'org-audit', values: {} }],
  [/smtp auth|authenticated smtp/i, { task: 'org-smtpauth', values: { state: 'off' } }],
  [/guest.*invit|invit.*guest/i, { task: 'org-guestinvites', values: { state: 'adminsAndGuestInviters' } }],
  [/calendar.*shar/i, { task: 'org-calsharing', values: { access: 'AvailabilityOnly' } }],
  [/direct send/i, { task: 'org-directsend', values: { state: 'on' } }],
];
const jobFor = (a) => (JOBS.find(([re]) => re.test(a.title)) || [])[1] || null;

const MARKED = { Ignored: 'Risk accepted', ThirdParty: 'Resolved through third party', Reviewed: 'Resolved through alternate mitigation' };

const pts = (n) => num(Math.round(n * 100) / 100);

function actionLinks(a) {
  const url = MS_HOST.test(a.url || '') ? a.url : DEFENDER_SCORE;
  const job = a.state === 'done' ? null : jobFor(a);
  // Both only work inside TenantHop, so a saved copy of the report (which links nowhere outside) hides them.
  return [
    `<a class="fixlink" href="open?u=${encodeURIComponent(url)}">Open in TenantHop</a>`,
    job ? `<a class="fixlink" href="fix?task=${encodeURIComponent(job.task)}&amp;v=${encodeURIComponent(JSON.stringify(job.values))}">Fix with PowerShell…</a>` : '',
  ]
    .filter(Boolean)
    .join(' ');
}

function row(a) {
  const marked = a.marked ? ` ${tag(MARKED[a.marked.state] || a.marked.state)}` : '';
  const details = [a.status && `<span class="sub">${esc(a.status)}</span>`, a.steps && `<details class="steps"><summary>How to do it</summary><div class="pre">${esc(a.steps)}</div>${a.impactText ? `<p class="small"><b>Effect on users:</b> ${esc(a.impactText)}</p>` : ''}</details>`]
    .filter(Boolean)
    .join('');
  return [
    cell(`${esc(a.title)}${marked}${details}`, a.title.toLowerCase()),
    cell(`<span class="nw">${esc(a.category || '')}</span>`, String(a.category || '').toLowerCase()),
    cell(a.state === 'done' ? `<span class="nw">${pts(a.max)} of ${pts(a.max)}</span>` : `<span class="nw">+${pts(a.gain)}</span><span class="sub nw">${pts(a.score)} of ${pts(a.max)} now</span>`, a.state === 'done' ? -1 : a.gain),
    cell(a.impact && a.impact !== 'Unknown' ? `<span class="nw">${esc(a.impact)}</span>` : '<span class="dim">Not given</span>', a.impact || ''),
    cell(actionLinks(a), ''),
  ];
}

const COLS = [{ label: 'Recommendation', wide: true }, { label: 'Area' }, { label: 'Points', num: true }, { label: 'Effect on users' }, { label: '' }];

function secureScoreTab(d) {
  const s = d.secureScore;
  if (!s) return d.notes.secureScore ? `<section><h2>Secure Score</h2>${note(d, 'secureScore')}</section>` : '<section><h2>Secure Score</h2><p class="lead">Not in this report.</p></section>';
  if (!Array.isArray(s.all)) return `<section><h2>Secure Score</h2><p class="lead">This report was made before TenantHop listed every recommendation. Run the report again to see them all here.</p></section>`;
  const left = s.all.filter((a) => a.state !== 'done');
  const done = s.all.filter((a) => a.state === 'done');
  const gain = left.reduce((t, a) => t + a.gain, 0);
  const marked = left.filter((a) => a.marked).length;
  const pct = s.max ? Math.round((s.current / s.max) * 100) : 0;
  return `<section><h2>Secure Score <span class="dim">${pct}%</span></h2>
    <p class="lead">${pts(s.current)} of ${pts(s.max)} points. Microsoft scores ${num(s.all.length)} recommendations for this tenant: ${num(done.length)} done, and ${num(left.length)} still worth ${pts(gain)} points${marked ? `, ${num(marked)} of them marked in the Defender portal` : ''}. Only the recommendations this tenant's licences cover are scored.</p>
    <p class="lead small">Open in TenantHop opens the setting in this tenant's tab, already signed in. Fix with PowerShell opens a TenantHop job, filled in for you to check before it runs. Changes show in Secure Score the next day, after Microsoft works it out again. To mark something as handled another way, or as a risk you accept, use Secure Score in the Defender portal.</p>
    <h3>To do <span class="dim">${num(left.length)}</span></h3>
    ${table('ss-todo', COLS, left.map(row), { empty: 'Nothing left to do.' })}
    <details class="done"><summary><h3>Done <span class="dim">${num(done.length)}</span></h3></summary>
    ${table('ss-done', COLS, done.map(row), { empty: 'None done yet.' })}</details></section>`;
}

module.exports = { secureScoreTab, jobFor, MS_HOST };
