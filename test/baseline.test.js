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

test('licence overview: spare and on blocked users, free ones listed but flagged', () => {
  const d = {
    licences: [
      { name: 'Microsoft 365 Business Premium', total: 10, used: 8, free: false },
      { name: 'Teams Exploratory', total: 100, used: 1, free: true },
    ],
    users: [{ enabled: false, licences: ['Microsoft 365 Business Premium'] }, { enabled: true, licences: ['Microsoft 365 Business Premium'] }],
  };
  assert.deepEqual(licenceUse(d), [
    { name: 'Microsoft 365 Business Premium', total: 10, used: 8, spare: 2, blocked: 1 },
    { name: 'Teams Exploratory', total: 100, used: 1, spare: 99, blocked: 0, free: true },
  ]);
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
  const { esc } = require('../src/report/render');
  for (const c of CHECKS) assert.ok(html.includes(esc(c.label)), c.label);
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

test('baseline: unused accounts, app consent, guest invites, DMARC, audit log, admin accounts', () => {
  const now = NOW;
  const old = now - 200 * 864e5;
  const d = {
    generatedAt: now,
    security: { securityDefaults: true, caPolicies: [], appConsent: 'all', guestInvites: 'everyone' },
    users: [
      { id: 'a', name: 'Admin', enabled: true, licences: ['Microsoft 365 Business Premium'], created: old, lastSignIn: now - 864e5, mfa: { registered: true } },
      { id: 'b', name: 'Gone Quiet', enabled: true, licences: ['Microsoft 365 Business Basic'], created: old, lastSignIn: old },
      { id: 'g', name: 'Old Guest', guest: true, enabled: true, licences: [], created: old, lastSignIn: null },
      { id: 'n', name: 'New Starter', enabled: true, licences: [], created: now - 5 * 864e5, lastSignIn: null },
    ],
    roles: [{ name: 'Global Administrator', members: [{ kind: 'user', id: 'a' }] }],
    mailSettings: { smtpAuthOff: true, auditOn: true, unifiedAudit: false },
    mailChecks: [
      { domain: 'contoso.com', status: 'WARN', dmarc: { record: 'v=DMARC1; p=none', policy: 'none' } },
      { domain: 'contoso.co.uk', status: 'OK', dmarc: { record: 'v=DMARC1; p=reject', policy: 'reject' } },
    ],
  };
  const b = byId(baseline(d));
  assert.equal(b.staleUsers.status, 'warn');
  assert.match(b.staleUsers.detail, /Gone Quiet/);
  assert.doesNotMatch(b.staleUsers.detail, /New Starter/, 'new accounts are left out');
  assert.equal(b.staleGuests.status, 'warn');
  assert.equal(b.staleGuests.fix.task, 'user-staleguests');
  assert.equal(b.appConsent.fix.task, 'org-appconsent');
  assert.equal(b.guestInvites.status, 'warn');
  assert.equal(b.dmarc.status, 'warn');
  assert.match(b.dmarc.detail, /contoso\.com/);
  assert.equal(b.unifiedAudit.status, 'bad');
  assert.equal(b.unifiedAudit.fix.task, 'org-audit');
  assert.equal(b.adminsSeparate.status, 'warn');
  // Every fix names a job that exists, with values the job accepts.
  const { taskById, cleanValues } = require('../src/powershell');
  for (const x of Object.values(b)) if (x.fix) assert.doesNotThrow(() => cleanValues(taskById(x.fix.task), x.fix.values), x.id);
  // Without sign-in times (no Entra ID P1) the unused-account checks say so.
  const noP1 = byId(baseline({ ...d, users: d.users.map((u) => ({ ...u, lastSignIn: undefined })) }));
  assert.equal(noP1.staleUsers.status, 'unknown');
});

test('summary: mailboxes nearly full and renewals', () => {
  const { mailboxUse, renewals } = require('../src/report/baseline');
  const m = mailboxUse({ mailboxes: [{ name: 'Big', address: 'b@x.com', type: 'User', size: 47 * 1024 ** 3, quota: '50 GB' }, { name: 'Small', address: 's@x.com', size: 1024 ** 3, quota: '50 GB' }, { name: 'Unknown', size: null, quota: '50 GB' }] });
  assert.deepEqual(m.map((x) => [x.name, x.pct]), [['Big', 94]]);
  const r = renewals({ generatedAt: NOW, licences: [{ name: 'A', nextDate: NOW + 864e5 * 10, total: 5 }, { name: 'Free', free: true, nextDate: NOW }, { name: 'T', trial: true, free: true, nextDate: NOW + 864e5 }] });
  assert.deepEqual(r.map((x) => x.name), ['T', 'A']);
});

test('changes: new Global Admin and forwarding outside are urgent', () => {
  const { diff, SNAP_VERSION } = require('../src/report/changes');
  const base = { v: SNAP_VERSION, at: 1, users: [], admins: [], licences: [], mailboxes: [{ address: 'sam@contoso.com', name: 'Sam', type: 'User', forwardTo: '' }], contacts: [], groups: [], devices: [], mailDomains: ['contoso.com'], dkim: [] };
  const next = { ...base, at: 2, admins: [{ role: 'Global Administrator', id: 'x', name: 'Eve' }], mailboxes: [{ address: 'sam@contoso.com', name: 'Sam', type: 'User', forwardTo: 'sam@gmail.com' }] };
  const r = diff(base, next);
  assert.equal(r.urgent.length, 2);
  assert.match(r.urgent.join('|'), /Global Administrator: Eve/);
  assert.match(r.urgent.join('|'), /outside, to sam@gmail.com/);
  // Forwarding inside the organisation isn't urgent.
  const inside = diff(base, { ...base, at: 2, mailboxes: [{ address: 'sam@contoso.com', name: 'Sam', type: 'User', forwardTo: 'amy@contoso.com' }] });
  assert.equal(inside.urgent.length, 0);
});

test('PowerShell: a job for several tenants signs in to each in turn', () => {
  const ps = require('../src/powershell');
  const sc = ps.buildBulkScript({ targets: [{ tenantName: 'A Ltd', conn: { upn: 'a@a.com', tenant: 'a.com' } }, { tenantName: "B's", conn: { upn: 'me@msp.com', tenant: 'b.com', partner: true, org: 'b.onmicrosoft.com' } }], taskId: 'org-smtpauth', values: { state: 'off' } });
  assert.equal((sc.match(/Connect-ExchangeOnline @THp/g) || []).length, 2);
  assert.equal((sc.match(/Disconnect-ExchangeOnline/g) || []).length, 4, 'signed out after each, and if it reached the wrong tenant');
  assert.match(sc, /-DelegatedOrganization 'b\.onmicrosoft\.com'/);
  assert.match(sc, /B''s/);
  assert.throws(() => ps.buildBulkScript({ targets: [{ tenantName: 'A', conn: { upn: 'a@a.com' } }], taskId: 'cal-grant', values: {} }), /PS_BAD_INPUT/, 'jobs with names typed in run for one tenant');
});

test('licences: nonprofit grants are left out of unused licences, unless counted by hand', () => {
  const { leftOut, isNonprofit } = require('../src/report/skus');
  assert.ok(isNonprofit('M365_BUSINESS_BASIC_NONPROFIT'));
  assert.ok(isNonprofit('Microsoft 365 Business Basic (Nonprofit grant)'));
  assert.ok(!isNonprofit('Microsoft 365 Business Premium'));
  assert.ok(leftOut({ name: 'Microsoft 365 Business Basic Grant for Nonprofits' }));
  assert.ok(!leftOut({ name: 'Microsoft 365 Business Basic Grant for Nonprofits' }, { 'Microsoft 365 Business Basic Grant for Nonprofits': false }), 'counted by hand');
  assert.ok(leftOut({ name: 'Microsoft 365 Business Basic' }, { 'Microsoft 365 Business Basic': true }), 'left out by hand');
  const { renderOverviewReport } = require('../src/report/overview');
  const meta = { createdAt: NOW, summary: { baseline: [], licenceUse: [{ name: 'Business Basic Nonprofit', total: 300, used: 12, spare: 288, blocked: 0, nonprofit: true }, { name: 'Microsoft 365 Business Premium', total: 10, used: 8, spare: 2, blocked: 0 }] } };
  const html = renderOverviewReport([{ name: 'Charity', meta }], { now: NOW, prices: { 'Business Basic Nonprofit': 5, 'Microsoft 365 Business Premium': 18 } });
  assert.match(html, /Business Basic Nonprofit \(nonprofit, not counted\)/, 'still listed');
  assert.match(html, /<b>2<\/b><span>paid licences unused|£36/, 'only the paid one is added up');
  assert.doesNotMatch(html, /£1,476|1476/, 'the nonprofit one costs nothing');
  assert.match(html, /2 paid licences are not assigned/);
  // A blocked user with only a nonprofit grant isn't paying for anything.
  const b = byId(baseline({ users: [{ id: 'x', name: 'Gone', enabled: false, licences: ['Business Basic Nonprofit'] }], licences: [{ name: 'Business Basic Nonprofit', nonprofit: true }] }));
  assert.equal(b.licences.status, 'ok');
});

test('renewals: an old subscription that ended does not make a licence in use look expired', async () => {
  const d = await collect(clients(), { now: NOW });
  const spb = d.licences.find((l) => l.code === 'SPB');
  assert.equal(spb.subStatus, 'Enabled');
  assert.equal(spb.nextDate, NOW + 200 * 864e5, 'the date of the subscription in use, not when the old one is deleted');
  const r = require('../src/report/baseline').renewals(d).find((x) => x.name === spb.name);
  assert.equal(r.state, '');
});

test('licences: free sign-up licences are recognised, by code, name or seat count', () => {
  const { isFreeSku, leftOut } = require('../src/report/skus');
  assert.ok(isFreeSku('RIGHTSMANAGEMENT_ADHOC'));
  assert.ok(isFreeSku('SOMETHING_NEW', 10000), 'bulk seats');
  assert.ok(!isFreeSku('O365_BUSINESS_ESSENTIALS', 18));
  assert.ok(leftOut({ name: 'RIGHTSMANAGEMENT ADHOC', total: 10000 }), 'older reports, by name');
  assert.ok(!leftOut({ name: 'Microsoft 365 Business Basic', total: 18 }));
});

test('licences: seats on an old subscription that ended are not counted as suspended', async () => {
  const d = await collect(clients(), { now: NOW });
  const spb = d.licences.find((l) => l.code === 'SPB');
  assert.equal(spb.suspended, 0);
  assert.equal(spb.oldSeats, 3);
});

test('report: problems the app can fix have a Fix link, hidden outside the app', async () => {
  const { render } = require('../src/report/render');
  const d = await collect(clients(), { now: NOW });
  const html = render(d, { tenantName: 'X', adminUpn: 'a@x.com' });
  const m = /<a class="fixlink" href="fix\?task=([a-z-]+)&amp;v=([^"]+)">/.exec(html);
  assert.ok(m, 'a fix link');
  assert.ok(require('../src/powershell').taskById(m[1]));
  assert.doesNotThrow(() => JSON.parse(decodeURIComponent(m[2])));
  assert.match(html, /\.fixlink\{display:none/);
});

test('licences: an ended licence is "Replaced" when its users have another one, "Expired" when someone would be left without', async () => {
  const { markReplaced } = require('../src/report/collect');
  const make = (users) => ({
    licences: [
      { name: 'Microsoft 365 Business Basic', total: 24, used: 25, subStatus: 'Expired', status: 'Enabled', nextDate: NOW - 25 * 864e5 },
      { name: 'Microsoft 365 Business Standard', total: 25, used: 25, subStatus: 'Enabled', status: 'Enabled' },
      { name: 'Teams Exploratory', total: 100, used: 1, free: true, subStatus: 'Enabled', status: 'Enabled' },
    ],
    users,
  });
  const moved = make([
    { name: 'A', enabled: true, licences: ['Microsoft 365 Business Basic', 'Microsoft 365 Business Standard'] },
    { name: 'B', enabled: true, licences: ['Microsoft 365 Business Standard'] },
    { name: 'Gone', enabled: false, licences: ['Microsoft 365 Business Basic'] },
  ]);
  markReplaced(moved);
  assert.equal(moved.licences[0].subStatus, 'Replaced');
  // In a whole report: nobody is left with only the ended one, so it isn't counted as expired.
  const d = await collect(clients(), { now: NOW });
  const bb = d.licences.find((l) => l.code === 'O365_BUSINESS_ESSENTIALS');
  assert.equal(bb.subStatus, 'Replaced');
  const { summary, render } = require('../src/report/render');
  assert.ok(!(summary(d).expired || []).includes(bb.name));
  assert.ok(!require('../src/report/baseline').renewals(d).some((r) => r.name === bb.name));
  assert.match(render(d, { tenantName: 'X', adminUpn: 'a' }), /Ended, users have another licence/);
  // Someone who'd be left with only the ended licence (a free one doesn't count) keeps it Expired.
  const left = make([{ name: 'C', enabled: true, licences: ['Microsoft 365 Business Basic', 'Teams Exploratory'] }]);
  markReplaced(left);
  assert.equal(left.licences[0].subStatus, 'Expired');
  assert.equal(left.licences[0].stranded, 1);
});

test('licences: several subscriptions for one licence, one of them ended, is active with the soonest renewal', async () => {
  const fx = require('./report-fixture');
  const subs = [
    ...[1, 3, 12, 1, 1, 1, 1].map((n) => ({ skuPartNumber: 'SPB', status: 'Enabled', totalLicenses: n, nextLifecycleDateTime: new Date(fx.NOW + 140 * 864e5).toISOString() })),
    { skuPartNumber: 'SPB', status: 'Suspended', totalLicenses: 1, nextLifecycleDateTime: new Date(fx.NOW - 25 * 864e5).toISOString() },
    { skuPartNumber: 'SPB', status: 'Enabled', totalLicenses: 2, nextLifecycleDateTime: new Date(fx.NOW + 19 * 864e5).toISOString() },
  ];
  const c = fx.clients();
  const get = c.graph.all.bind(c.graph);
  c.graph.all = (p) => (p === 'directory/subscriptions' ? Promise.resolve(subs) : get(p));
  const d = await collect(c, { now: fx.NOW });
  const spb = d.licences.find((l) => l.code === 'SPB');
  assert.equal(spb.subStatus, 'Enabled');
  assert.equal(spb.nextDate, fx.NOW + 19 * 864e5);
  assert.equal(spb.suspended, 0);
  assert.equal(spb.subs.length, 9);
  // The report lists every subscription, and the licence row says there are more dates.
  const html = require('../src/report/render').render(d, { tenantName: 'X', adminUpn: 'a', appVersion: '9.9.9' });
  assert.match(html, /Subscriptions and their dates/);
  // The licence row lists each renewal date with its seats: 2 seats on the soonest, 20 on the other.
  const row = html.slice(html.indexOf('id="lic"'), html.indexOf('</table>', html.indexOf('id="lic"')));
  assert.match(row, /class="dates"/);
  assert.match(row, /2 seats/);
  assert.match(row, /20 seats/);
  assert.match(html, /TenantHop 9\.9\.9/);
  // Renewals: a line per renewal date (the ended subscription isn't a renewal), seats added up.
  const r = require('../src/report/baseline').renewals(d).filter((x) => x.name === spb.name);
  assert.deepEqual(r.map((x) => x.total), [2, 20]);
  // And when Microsoft uses a word we don't know for the active ones, they still count.
  subs.forEach((x) => x.status === 'Enabled' && (x.status = 'Active'));
  const d2 = await collect(c, { now: fx.NOW });
  assert.equal(d2.licences.find((l) => l.code === 'SPB').subStatus, 'Enabled');
});

test('changes: fixed security checks and Secure Score show in What changed', () => {
  const { diff, SNAP_VERSION } = require('../src/report/changes');
  const base = { v: SNAP_VERSION, at: 1, users: [], admins: [], licences: [], mailboxes: null, contacts: null, groups: null, devices: null, mailDomains: [], dkim: [] };
  const prev = { ...base, checks: [{ id: 'unifiedAudit', label: 'Audit log on', status: 'bad' }, { id: 'smtpAuth', label: 'SMTP AUTH off', status: 'ok' }, { id: 'dmarc', label: 'DMARC enforced', status: 'unknown' }], score: 36 };
  const cur = { ...base, at: 2, checks: [{ id: 'unifiedAudit', label: 'Audit log on', status: 'ok' }, { id: 'smtpAuth', label: 'SMTP AUTH off', status: 'warn' }, { id: 'dmarc', label: 'DMARC enforced', status: 'bad' }], score: 41.5 };
  const r = diff(prev, cur);
  const g = Object.fromEntries(r.groups.map((x) => [x.title, x.items]));
  assert.deepEqual(g['Security checks fixed'], ['Audit log on: was needs fixing, now fine']);
  assert.deepEqual(g['New or worse security problems'], ['SMTP AUTH off: was fine, now could be better']);
  assert.ok(!JSON.stringify(g).includes('DMARC'), "a result the report couldn't read before isn't a change");
  assert.match(g['Secure Score'][0], /36% → 41.5% \(up 5.5 points\)/);
  // An older previous report (no checks in its snapshot): the summary's checks are used instead.
  const old = diff({ ...base }, cur, { checks: prev.checks, score: 36 });
  assert.ok(old.groups.some((x) => x.title === 'Security checks fixed'));
});

test('changes: anything the report reads that changes is listed (but not sign-in times or sizes)', async () => {
  const { snapshotOf, diff } = require('../src/report/changes');
  const d1 = await collect(clients(), { now: NOW });
  const d2 = JSON.parse(JSON.stringify(d1));
  d2.generatedAt = NOW + 864e5;
  d2.mailSettings.unifiedAudit = !d1.mailSettings.unifiedAudit;
  d2.transportRules.push({ name: 'Block .exe', on: true, priority: 9, mode: 'Enforce', description: 'Reject attachments' });
  if (d2.security.caPolicies && d2.security.caPolicies[0]) d2.security.caPolicies[0].state = 'Off';
  d2.mailboxes[0].hidden = !d1.mailboxes[0].hidden;
  d2.mailboxes[0].size = (d1.mailboxes[0].size || 0) + 12345; // sizes aren't changes
  d2.users[0].lastSignIn = NOW; // nor sign-in times
  d2.users[0].department = 'Finance (new)';
  d2.domains.push({ name: 'new.example', verified: true, isDefault: false, isInitial: false, type: 'Managed', services: ['Email'] });
  const r = diff(snapshotOf(d1), snapshotOf(d2));
  const all = r.groups.flatMap((g) => g.items.map((i) => `${g.title} | ${i}`)).join('\n');
  assert.match(all, /Exchange settings \| Organisation: audit log (on|off) → (on|off)/);
  assert.match(all, /Mail flow rules \| Added: Block \.exe/);
  if (d1.security.caPolicies && d1.security.caPolicies[0]) assert.match(all, /Conditional Access policies \| .*: state \w+.* → Off/);
  assert.match(all, /Mailbox settings \| .*hidden from address book (yes|no) → (yes|no)/);
  assert.match(all, /User details \| .*department .* → Finance \(new\)/);
  assert.match(all, /Domains \| Added: new\.example/);
  assert.doesNotMatch(all, /size|sign-in time|last sign/i);
  // A section that couldn't be read this time isn't reported as everything removed.
  const d3 = JSON.parse(JSON.stringify(d1));
  d3.notes.mailflow = 'Not allowed';
  d3.noteKinds.mailflow = 'permission';
  d3.transportRules = [];
  assert.doesNotMatch(JSON.stringify(diff(snapshotOf(d1), snapshotOf(d3))), /Removed/);
  // Nothing changed: nothing listed.
  assert.equal(diff(snapshotOf(d1), snapshotOf(JSON.parse(JSON.stringify(d1)))).count, 0);
});

test('Overview export: one CSV per tab, safe in Excel', async () => {
  const { overviewCsv } = require('../src/report/overview');
  const d = await collect(clients(), { now: NOW });
  const s = summary(d);
  s.mailboxFull = [{ name: '=HYPERLINK("x")', address: 'a@b.com', type: 'Shared', size: 47 * 1024 ** 3, quota: 50 * 1024 ** 3, pct: 94 }];
  const tenants = [{ name: 'Contoso', meta: { createdAt: NOW, summary: s }, accepted: {} }, { name: 'No report Ltd', meta: null }];
  for (const kind of ['security', 'licences', 'renewals', 'changes', 'mailboxes']) {
    const csv = overviewCsv(tenants, kind, { now: NOW });
    assert.ok(csv.startsWith('﻿"'), kind);
    assert.ok(csv.split('\r\n').length >= 2, kind);
  }
  assert.match(overviewCsv(tenants, 'security', { now: NOW }), /"No report Ltd","No report"/);
  assert.match(overviewCsv(tenants, 'mailboxes', { now: NOW }), /"'=HYPERLINK\(""x""\)"/, 'formulas made harmless');
  assert.throws(() => overviewCsv(tenants, 'nope'), /BAD_INPUT/);
});

test('licence tidy-up plan: keep the biggest, fold the rest in before each renews', () => {
  // The plan is worked out in the app; the same rules, checked here on the summary shape.
  const { summary } = require('../src/report/render');
  const d = { licences: [{ name: 'Business Basic', free: false, subs: [{ seats: 12, next: NOW + 120 * 864e5 }, { seats: 1, next: NOW + 20 * 864e5 }, { seats: 2, next: NOW + 3 * 864e5 }, { seats: 1, next: NOW - 5 * 864e5, ended: true }] }] };
  const ls = summary({ ...d, generatedAt: NOW, users: [], roles: [], domains: [], groups: [], devices: [], mailboxes: [], mailChecks: [], notes: {}, noteKinds: {}, security: {}, checks: [] }).licenceSubs;
  assert.equal(ls.length, 1);
  assert.equal(ls[0].subs.length, 3, 'ended subscriptions left out');
});
