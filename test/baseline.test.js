'use strict';
// 1.8: the security baseline, licence overview and Secure Score history from a report.

const test = require('node:test');
const assert = require('node:assert/strict');
const { baseline, licenceUse, weeklyScores, CHECKS } = require('../src/report/baseline');
const { clients, NOW } = require('./report-fixture');
const { collect } = require('../src/report/collect');
const { summary } = require('../src/report/render');

const byId = (list) => Object.fromEntries(list.map((b) => [b.id, b]));

test('baseline: every check gets an answer for the test tenant', async () => {
  const d = await collect(clients(), { now: NOW });
  const b = baseline(d);
  assert.deepEqual(
    b.map((x) => x.id),
    CHECKS.map((c) => c.id)
  );
  for (const x of b) assert.ok(['ok', 'warn', 'bad', 'unknown'].includes(x.status), `${x.id}: ${x.status}`);
  const s = summary(d);
  assert.equal(s.baseline.length, CHECKS.length, 'saved with the report summary');
  assert.ok(Array.isArray(s.licenceUse));
});

test('baseline: MFA, admins, SMTP AUTH and forwarding', () => {
  const d = {
    security: { securityDefaults: false, caPolicies: [{ name: 'Block legacy authentication', state: 'On' }, { name: 'Old', state: 'Off' }] },
    users: [
      { id: 'a', name: 'Admin One', enabled: true, licences: [], mfa: { registered: true } },
      { id: 'b', name: 'Admin Two', enabled: true, licences: [], mfa: { registered: false } },
      { id: 'c', name: 'Gone', enabled: false, licences: ['Microsoft 365 Business Premium'] },
    ],
    roles: [{ name: 'Global Administrator', members: [{ kind: 'user', id: 'a' }, { kind: 'user', id: 'b' }] }],
    mailSettings: { smtpAuthOff: false, auditOn: true },
    mailChecks: [{ domain: 'contoso.com', status: 'OK' }, { domain: 'contoso.co.uk', status: 'WARN' }],
    domains: [{ name: 'contoso.com' }],
    mailboxes: [{ name: 'Sam', address: 'sam@contoso.com', forwardTo: 'sam@gmail.com' }, { name: 'Info', address: 'info@contoso.com', forwardTo: 'sales@contoso.com' }],
    secureScore: { current: 45, max: 100 },
  };
  const b = byId(baseline(d));
  assert.equal(b.mfa.status, 'ok');
  assert.equal(b.legacy.status, 'ok', 'a policy named for legacy authentication');
  assert.equal(b.adminMfa.status, 'bad');
  assert.match(b.adminMfa.detail, /Admin Two/);
  assert.equal(b.admins.status, 'ok');
  assert.equal(b.smtpAuth.status, 'warn');
  assert.deepEqual(b.smtpAuth.fix, { task: 'org-smtpauth', values: { state: 'off' } }, 'fix opens the PowerShell job');
  assert.equal(b.mail.status, 'warn');
  assert.equal(b.forwarding.status, 'bad');
  assert.match(b.forwarding.detail, /gmail\.com/);
  assert.doesNotMatch(b.forwarding.detail, /sales@contoso/, 'forwarding inside the tenant is fine');
  assert.equal(b.licences.status, 'warn');
  assert.equal(b.score.status, 'warn');

  const none = byId(baseline({}));
  assert.ok(Object.values(none).every((x) => x.status === 'unknown'), 'an empty report says unknown, not ok');
});

test('licence overview: spare and on blocked users, free ones left out', () => {
  const d = {
    licences: [
      { name: 'Microsoft 365 Business Premium', total: 10, used: 8, free: false },
      { name: 'Teams Exploratory', total: 100, used: 1, free: true },
    ],
    users: [{ enabled: false, licences: ['Microsoft 365 Business Premium'] }, { enabled: true, licences: ['Microsoft 365 Business Premium'] }],
  };
  assert.deepEqual(licenceUse(d), [{ name: 'Microsoft 365 Business Premium', total: 10, used: 8, spare: 2, blocked: 1 }]);
});

test('Secure Score history: a point a week, and the newest', () => {
  const day = 864e5;
  const daily = Array.from({ length: 30 }, (_, i) => ({ at: i * day, pct: 40 + i / 2 }));
  const w = weeklyScores(daily);
  assert.deepEqual(
    w.map(([at]) => at / day),
    [0, 7, 14, 21, 28, 29]
  );
  assert.equal(w[w.length - 1][1], 54.5);
  assert.deepEqual(weeklyScores([]), []);
});

test('client summary: plain words, escaped, works without changes or history', async () => {
  const { renderClient } = require('../src/report/client');
  const d = await collect(clients(), { now: NOW });
  const meta = { tenantName: 'Contoso <Ltd>', createdAt: NOW, summary: summary(d) };
  const html = renderClient(meta);
  assert.match(html, /Contoso &lt;Ltd&gt;/);
  assert.doesNotMatch(html, /<Ltd>/);
  assert.match(html, /Security checks/);
  assert.doesNotMatch(html, /<script/i);
  for (const c of CHECKS) assert.ok(html.includes(c.label.replace(/&/g, '&amp;')), c.label);
  // An old summary (no baseline) still renders, with a hint to run it again.
  assert.match(renderClient({ tenantName: 'Old', createdAt: NOW, summary: { users: 3 } }), /made before security checks/);
  // Changes and a score history show when present.
  const more = renderClient({
    tenantName: 'X',
    createdAt: NOW,
    summary: { ...meta.summary, scoreHistory: [[NOW - 30 * 864e5, 40], [NOW, 55]], changes: 1, changesSince: NOW - 7 * 864e5, changeGroups: [{ title: 'New users', n: 7, items: ['A', 'B', 'C', 'D', 'E'] }] },
  });
  assert.match(more, /<svg/);
  assert.match(more, /and 2 more/);
});

test('report: Secure Score chart needs two points', () => {
  const { scoreChart } = require('../src/report/render');
  assert.equal(scoreChart([]), '');
  assert.equal(scoreChart([{ at: NOW, pct: 50 }]), '');
  const svg = scoreChart([{ at: NOW - 864e5 * 10, pct: 50 }, { at: NOW, pct: 61.5 }]);
  assert.match(svg, /up 11.5 points/);
});

test('baseline: mailbox auditing off links to the job that turns it on', () => {
  const { taskById } = require('../src/powershell');
  const b = byId(baseline({ mailSettings: { auditOn: false, smtpAuthOff: false } }));
  assert.equal(b.audit.fix.task, 'org-mbxaudit');
  assert.ok(taskById('org-mbxaudit'));
  assert.ok(taskById(b.smtpAuth.fix.task).inputs.some((i) => i.name === 'state' && i.options.some(([v]) => v === b.smtpAuth.fix.values.state)));
});

test('overview PDF: lists what needs changing, escapes names, notes tenants without checks', async () => {
  const { renderOverviewReport } = require('../src/report/overview');
  const d = await collect(clients(), { now: NOW });
  const s = summary(d);
  const html = renderOverviewReport(
    [
      { name: 'Contoso <Ltd>', meta: { createdAt: NOW, summary: s } },
      { name: 'Old One', meta: { createdAt: NOW - 40 * 864e5, summary: { users: 2 } } },
      { name: 'Never', meta: null },
    ],
    { now: NOW, jobTitle: (id) => (id === 'mbx-rules' ? 'Show inbox rules and forwarding' : '') }
  );
  assert.match(html, /Contoso &lt;Ltd&gt;/);
  assert.doesNotMatch(html, /<Ltd>/);
  assert.match(html, /What needs changing, by customer/);
  assert.match(html, /No report with security checks: Never, Old One/);
  assert.doesNotMatch(html, /<script/i);
  assert.match(renderOverviewReport([], { now: NOW }), /No customer has a report/);
});
