'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const oauth = require('../src/report/oauth');
const { graphClient, exchangeClient, mapLimit } = require('../src/report/api');
const { collect, toBytes, toMs } = require('../src/report/collect');
const { render, summary } = require('../src/report/render');
const { ReportStore } = require('../src/report/store');
const { skuName } = require('../src/report/skus');
const fake = require('./report-fixture');

const res = (status, body, headers = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: (k) => headers[k.toLowerCase()] ?? null },
  text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
});

test('sign-in: picks the tenant to sign in to', () => {
  assert.equal(oauth.authority({ tenantId: '9F3C2A1E-77B0-4C1D-8A52-1E0F4D7B0A11' }), '9f3c2a1e-77b0-4c1d-8a52-1e0f4d7b0a11');
  assert.equal(oauth.authority({ domain: 'Contoso.com' }), 'contoso.com');
  assert.equal(oauth.authority({ email: 'admin@contoso.onmicrosoft.com' }), 'contoso.onmicrosoft.com');
  assert.equal(oauth.authority({}), 'organizations');
});

test('sign-in: request and reply handling', () => {
  const { verifier, challenge } = oauth.pkcePair();
  assert.equal(challenge, crypto.createHash('sha256').update(verifier).digest('base64url'));
  const u = new URL(oauth.authorizeUrl({ tenant: 'contoso.com', clientId: 'cid', scope: 'a b', redirectUri: 'http://localhost', state: 's1', challenge, loginHint: 'admin@contoso.com' }));
  assert.equal(u.pathname, '/contoso.com/oauth2/v2.0/authorize');
  assert.equal(u.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(u.searchParams.get('login_hint'), 'admin@contoso.com');

  assert.deepEqual(oauth.parseRedirect('http://localhost/?code=abc&state=s1', 'http://localhost', 's1'), { code: 'abc' });
  assert.deepEqual(oauth.parseRedirect('http://localhost:80/?code=abc&state=s1', 'http://localhost', 's1'), { code: 'abc' });
  assert.equal(oauth.parseRedirect('http://localhost/?code=abc&state=other', 'http://localhost', 's1').error, 'state_mismatch');
  assert.equal(oauth.parseRedirect('https://login.microsoftonline.com/common/oauth2/v2.0/authorize?x=1', 'http://localhost', 's1'), null);
  assert.equal(oauth.parseRedirect('https://evil.example/?code=abc&state=s1', 'http://localhost', 's1'), null);
  const native = oauth.parseRedirect(`${oauth.NATIVE_REDIRECT}?error=access_denied&error_description=AADSTS65004%3A+declined&state=s1`, oauth.NATIVE_REDIRECT, 's1');
  assert.equal(native.error, 'access_denied');
  assert.match(oauth.describeSignInError(native.error, native.description), /declined/);
  assert.match(oauth.describeSignInError('x', 'AADSTS53003: blocked'), /Conditional Access/);
});

test('sign-in: code is swapped for a token', async () => {
  const payload = Buffer.from(JSON.stringify({ tid: 'tid-1', upn: 'admin@contoso.com' })).toString('base64url');
  let sent;
  const t = await oauth.redeemCode({ tenant: 'contoso.com', clientId: 'cid', scope: 's', redirectUri: 'http://localhost', code: 'c', verifier: 'v' }, async (u, o) => {
    sent = { u, o };
    return { ok: true, status: 200, json: async () => ({ access_token: `x.${payload}.y`, expires_in: 3600 }) };
  });
  assert.equal(t.tid, 'tid-1');
  assert.equal(t.upn, 'admin@contoso.com');
  assert.match(sent.o.body, /code_verifier=v/);
  assert.equal(sent.o.headers.Origin, undefined, 'no Origin header, or Microsoft treats it as a web page app');
  await assert.rejects(
    oauth.redeemCode({ tenant: 't', clientId: 'c', scope: 's', redirectUri: 'r', code: 'c', verifier: 'v' }, async () => ({ ok: false, status: 400, json: async () => ({ error: 'invalid_grant' }) })),
    /REPORT_SIGNIN_FAILED/
  );
});

test('graph client follows pages, waits when throttled, reads plain counts', async () => {
  const calls = [];
  const pages = {
    'https://graph.microsoft.com/v1.0/users': [res(429, {}, { 'retry-after': '1' }), res(200, { value: [1, 2], '@odata.nextLink': 'https://graph.microsoft.com/v1.0/users?page=2' })],
    'https://graph.microsoft.com/v1.0/users?page=2': [res(200, { value: [3] })],
    'https://graph.microsoft.com/v1.0/groups/g/members/$count': [res(200, '17')],
    'https://graph.microsoft.com/v1.0/denied': [res(403, { error: { code: 'Authorization_RequestDenied', message: 'Insufficient privileges' } })],
  };
  const g = graphClient('tok', async (u, o) => (calls.push(o.headers.Authorization), pages[u].shift()), { wait: async () => {} });
  assert.deepEqual(await g.all('users'), [1, 2, 3]);
  assert.equal(Number((await g.get('groups/g/members/$count')).text), 17);
  await assert.rejects(g.get('denied'), (e) => e.status === 403 && e.code === 'Authorization_RequestDenied');
  assert.ok(calls.every((h) => h === 'Bearer tok'));
});

test('exchange client sends cmdlets and follows pages', async () => {
  const seen = [];
  const exo = exchangeClient('tok', 'tid', 'UPN:admin@contoso.com', async (u, o) => {
    seen.push({ u, body: JSON.parse(o.body), anchor: o.headers['X-AnchorMailbox'] });
    return seen.length === 1 ? res(200, { value: [{ a: 1 }], '@odata.nextLink': 'https://outlook.office365.com/adminapi/beta/tid/InvokeCommand?$skiptoken=2' }) : res(200, { value: [{ a: 2 }] });
  }, { wait: async () => {} });
  assert.deepEqual(await exo.run('Get-Mailbox', { ResultSize: 'Unlimited' }, 'DisplayName'), [{ a: 1 }, { a: 2 }]);
  assert.equal(seen[0].u, 'https://outlook.office365.com/adminapi/beta/tid/InvokeCommand?$select=DisplayName');
  assert.deepEqual(seen[0].body, { CmdletInput: { CmdletName: 'Get-Mailbox', Parameters: { ResultSize: 'Unlimited' } } });
  assert.equal(seen[1].body.CmdletInput.CmdletName, 'Get-Mailbox', 'next page repeats the same command');

  // An admin without a mailbox can't route requests: retried through the system mailbox.
  const anchors = [];
  const exo2 = exchangeClient('tok', 'tid', 'UPN:admin@contoso.com', async (_u, o) => {
    anchors.push(o.headers['X-AnchorMailbox']);
    return anchors.length === 1 ? res(400, { error: { code: 'x', message: 'The anchor mailbox could not be found' } }) : res(200, { value: [] });
  }, { wait: async () => {}, fallbackAnchor: 'UPN:SystemMailbox{x}@contoso.onmicrosoft.com' });
  await exo2.run('Get-TransportRule');
  assert.deepEqual(anchors, ['UPN:admin@contoso.com', 'UPN:SystemMailbox{x}@contoso.onmicrosoft.com']);
});

test('cancelling stops requests at once, without retrying', async () => {
  let calls = 0;
  const g = graphClient('tok', async () => {
    calls++;
    throw new Error('REPORT_CANCELLED');
  });
  await assert.rejects(g.all('users'), /REPORT_CANCELLED/);
  assert.equal(calls, 1);
});

test('mapLimit keeps order and limits how many run at once', async () => {
  let running = 0;
  let peak = 0;
  const out = await mapLimit([5, 1, 4, 2, 3], 2, async (x) => {
    peak = Math.max(peak, ++running);
    await new Promise((r) => setTimeout(r, x));
    running--;
    return x * 10;
  });
  assert.deepEqual(out, [50, 10, 40, 20, 30]);
  assert.equal(peak, 2);
});

test('exchange values are read correctly', () => {
  assert.equal(toBytes('1.234 GB (1,325,000,000 bytes)'), 1325000000);
  assert.equal(toBytes(42), 42);
  assert.equal(toMs('/Date(1700000000000)/'), 1700000000000);
  assert.equal(toMs('2026-11-30T10:00:00Z'), Date.parse('2026-11-30T10:00:00Z'));
  assert.equal(toMs(null), null);
  assert.equal(skuName('SPB'), 'Microsoft 365 Business Premium');
  assert.equal(skuName('SOME_NEW_THING'), 'SOME NEW THING');
});

test('collect: full tenant', async () => {
  const progress = [];
  const d = await collect(fake.clients(), { now: fake.NOW, onProgress: (p) => progress.push(p.step) });
  assert.equal(d.org.name, 'Contoso Ltd');
  assert.equal(d.users.length, 5);
  const amy = d.users.find((u) => u.upn.startsWith('amy'));
  assert.deepEqual(amy.licences, ['Microsoft 365 Business Premium']);
  assert.ok(amy.lastSignIn > 0);
  assert.equal(d.roles[0].name, 'Global Administrator', 'Global admins listed first');
  assert.equal(d.groups.find((g) => g.name === 'Sales').members, 3);
  assert.equal(d.groups.find((g) => g.name === 'All Staff').type, 'Microsoft 365');
  const shared = d.mailboxes.find((m) => m.type === 'Shared');
  assert.deepEqual(shared.fullAccess, ['amy@contoso.com']);
  assert.equal(shared.size, 2147483648);
  assert.equal(d.mailboxes.find((m) => m.name === 'Ben Jones').forwardTo, 'ben@gmail.com');
  assert.equal(d.mailSettings.smtpAuthOff, false);
  assert.equal(Object.keys(d.notes).length, 0, JSON.stringify(d.notes));
  const text = d.checks.map((c) => c.text).join('\n');
  assert.match(text, /admin has no MFA method set up: Ben Jones/);
  assert.match(text, /forwards mail: Ben Jones → ben@gmail.com/);
  assert.match(text, /DKIM signing is off for contoso.com/);
  assert.match(text, /blocked account still has a licence/);
  assert.match(text, /SMTP AUTH is allowed/);
  assert.equal(d.checks[0].level, 'bad', 'worst first');
  assert.ok(progress.includes('Mailbox sizes'));
});

test('collect: without Entra P1, Intune or Exchange the rest still works', async () => {
  const d = await collect(fake.clients({ noPremium: true, noIntune: true, noExchange: true }), { now: fake.NOW, exchangeError: 'Exchange Online could not be reached.' });
  assert.equal(d.users.length, 5);
  assert.equal(d.users[0].lastSignIn, undefined, 'no sign-in times without P1');
  assert.match(d.notes.mfa, /admins only/);
  const ben = d.users.find((u) => u.upn.startsWith('ben'));
  assert.equal(ben.mfa.registered, false, 'admins still checked one by one');
  const amy = d.users.find((u) => u.upn.startsWith('amy'));
  assert.deepEqual(amy.mfa.methods, ['Authenticator app', 'Phone']);
  assert.ok(d.notes.intune);
  assert.ok(d.notes.ca);
  assert.equal(d.notes.exchange, 'Exchange Online could not be reached.');
  assert.match(d.checks.map((c) => c.text).join('\n'), /Ben Jones/);
});

test('licence renewal dates and Secure Score', async () => {
  const d = await collect(fake.clients(), { now: fake.NOW });
  const exo = d.licences.find((l) => l.code === 'EXCHANGESTANDARD');
  assert.equal(exo.trial, true);
  assert.equal(exo.nextDate, fake.NOW + 12 * 864e5);
  assert.match(d.checks.map((c) => c.text).join('\n'), /Trial ending within 30 days: Exchange Online \(Plan 1\)/);
  assert.equal(Math.round((d.secureScore.current / d.secureScore.max) * 100), 35);
  assert.deepEqual(d.secureScore.actions.map((a) => a.title).slice(0, 2), ['Ensure all users can complete multifactor authentication', 'Block legacy authentication']);
  assert.ok(!d.secureScore.actions.some((a) => a.title.includes('audit')), 'actions already done are not listed');
  const legacy = d.secureScore.actions.find((a) => a.title === 'Block legacy authentication');
  assert.equal(legacy.impactText, 'Users of older mail apps that use basic sign-in will be blocked.\nModern Outlook is not affected.');
  assert.match(legacy.steps, /blocks legacy authentication & test it/);
  assert.match(d.secureScore.actions[0].steps, /• Go to the Entra admin center\.\n• Select Protection > Identity protection\./);
  const ssHtml = render(d, { tenantName: 'Contoso' });
  const ssTable = ssHtml.slice(ssHtml.indexOf('id="ss"'), ssHtml.indexOf('</table>', ssHtml.indexOf('id="ss"')));
  assert.ok(ssTable.length > 0 && !/>Unknown</.test(ssTable), 'Unknown is replaced by Microsoft\'s description');
  assert.ok(ssTable.includes('Users of older mail apps'));
  assert.ok(ssHtml.includes('How to do it'));
  const html = render(d, { tenantName: 'Contoso' });
  assert.ok(html.includes('Microsoft Secure Score') && html.includes('Renews or ends'));
  const noScore = await collect(fake.clients({ noPremium: true }), { now: fake.NOW });
  assert.equal(noScore.secureScore, null);
  assert.equal(noScore.noteKinds.secureScore, 'permission');
});

test('changes since the last report', async () => {
  const { snapshotOf, diff, findIn } = require('../src/report/changes');
  const before = await collect(fake.clients(), { now: fake.NOW });
  const after = await collect(fake.clients(), { now: fake.NOW + 7 * 864e5 });
  // A week later: a new user, Dan removed, Cara blocked, Ben stopped forwarding, a new admin, one more licence.
  after.users = after.users.filter((u) => !u.upn.startsWith('dan'));
  after.users.push({ id: 'u-new', name: 'Nina New', upn: 'nina@contoso.com', mail: 'nina@contoso.com', enabled: true, guest: false, licences: ['Microsoft 365 Business Premium'] });
  after.users.find((u) => u.upn.startsWith('cara')).enabled = false;
  after.mailboxes.find((m) => m.name === 'Ben Jones').forwardTo = '';
  after.roles.find((r) => r.name === 'Global Administrator').members.push({ id: 'u-new', name: 'Nina New', upn: 'nina@contoso.com', kind: 'user' });
  after.licences.find((l) => l.code === 'SPB').total = 6;
  const ch = diff(snapshotOf(before), snapshotOf(after));
  const by = Object.fromEntries(ch.groups.map((g) => [g.title, g.items]));
  assert.deepEqual(by['New users'], ['Nina New – nina@contoso.com']);
  assert.deepEqual(by['Users removed'], ['Dan Old – dan@contoso.com']);
  assert.deepEqual(by['Blocked from signing in'], ['Cara Patel']);
  assert.deepEqual(by['New admin roles'], ['Nina New – Global Administrator']);
  assert.deepEqual(by['Licences bought or removed'], ['Microsoft 365 Business Premium: 5 → 6 owned']);
  assert.deepEqual(by['Mail forwarding'], ['Ben Jones stopped forwarding to ben@gmail.com']);
  assert.equal(ch.since, fake.NOW);
  assert.equal(diff(snapshotOf(before), snapshotOf(before)).count, 0);
  assert.equal(diff(null, snapshotOf(before)), null, 'first report: nothing to compare');
  const html = render(after, { tenantName: 'Contoso', changes: ch });
  assert.ok(html.includes('Changes since') && html.includes('Nina New'));
  // Search
  const snap = snapshotOf(before);
  assert.deepEqual(findIn(snap, 'ben').map((h) => h.address), ['ben@contoso.com']);
  assert.ok(findIn(snap, 'accountant').some((h) => h.kind === 'Contact'));
  assert.ok(findIn(snap, 'info@').some((h) => h.kind === 'Shared mailbox'));
  assert.deepEqual(findIn(snap, 'b'), [], 'needs at least 2 letters');
});

test('saved summaries: latest per tenant, search and keeping the newest', async () => {
  const { snapshotOf } = require('../src/report/changes');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'th-rep2-'));
  const key = crypto.randomBytes(32);
  const store = new ReportStore(dir, () => key);
  const d = await collect(fake.clients(), { now: fake.NOW });
  const snap = snapshotOf(d);
  const old = store.save({ tenantId: 't1', tenantName: 'Contoso', html: 'a', createdAt: 1, snapshot: snap });
  store.save({ tenantId: 't1', tenantName: 'Contoso', html: 'b', createdAt: 2 }); // made before 1.3.1: no summary
  store.save({ tenantId: 't2', tenantName: 'Fabrikam', html: 'c', createdAt: 3, snapshot: { ...snap, users: [] } });
  assert.equal(store.latestSnapshot('t1').meta.id, old.id, 'skips reports without a summary');
  assert.equal(store.latestSnapshot('t3'), null);
  const hits = store.search('amy');
  assert.ok(hits.length && hits.every((h) => h.tenantName === 'Contoso'));
  for (let i = 0; i < 4; i++) store.save({ tenantId: 't2', tenantName: 'Fabrikam', html: `x${i}`, createdAt: 10 + i });
  assert.equal(store.prune(2), 3, 'Contoso keeps both, Fabrikam keeps 2 of 5');
  assert.equal(store.list().filter((m) => m.tenantId === 't2').length, 2);
  assert.ok(store.list().some((m) => m.id === old.id), "another tenant's reports are untouched");
  assert.equal(store.prune(0), 0, '0 keeps everything');
});

test('missing parts say why and how to fix them', async () => {
  const { missingParts } = require('../src/report/render');
  const d = await collect(fake.clients({ noPremium: true, noIntune: true }), { now: fake.NOW });
  const parts = missingParts(d);
  const by = Object.fromEntries(parts.map((p) => [p.key, p]));
  assert.equal(by.intune.kind, 'licence');
  assert.match(by.intune.fix, /doesn't have Intune/);
  assert.equal(by.signins.kind, 'licence');
  assert.match(by.signins.fix, /Entra ID P1/);
  assert.equal(by.mfa.kind, 'licence');
  const html = render(d, { tenantName: 'Contoso' });
  assert.ok(html.includes('id="missing"'));
  assert.ok(html.includes('Not included'));
  const s = summary(d);
  assert.equal(s.partial, true);
  assert.ok(s.missing.some((m) => m.name === 'Intune devices' && m.kind === 'licence'));
  // Trimmed lists (e.g. only the newest 1,000 messages) are not "missing".
  d.notes.recentMail = 'Showing the newest 1,000 messages.';
  d.noteKinds.recentMail = 'info';
  assert.ok(!missingParts(d).some((p) => p.key === 'recentMail'));
  // A permission problem explains how to grant consent.
  const { errorKind } = require('../src/report/collect');
  assert.equal(errorKind({ status: 403, code: 'Authorization_RequestDenied', message: 'Insufficient privileges' }, 'devices'), 'permission');
});

test('report page: escapes tenant data and works without Exchange', async () => {
  const d = await collect(fake.clients({ evilName: true }), { now: fake.NOW });
  const html = render(d, { tenantName: 'Contoso <Ltd>', adminUpn: 'admin@contoso.com', appVersion: '1.3.0' });
  assert.ok(!html.includes('<img src=x onerror'), 'user-supplied text is escaped');
  assert.ok(html.includes('&lt;img src=x onerror'));
  assert.ok(html.includes('Contoso &lt;Ltd&gt;'));
  for (const tab of ['overview', 'admins', 'users', 'groups', 'licences', 'mailboxes', 'devices', 'mail', 'recent']) assert.ok(html.includes(`id="t-${tab}"`), tab);
  assert.ok(!/https?:\/\/(?!www\.w3)/.test(html.replace(/<meta[^>]*>/g, '')), 'no outside links or files');
  const s = summary(d);
  assert.equal(s.users, 4, 'guests are not counted as users');
  assert.ok(s.issues > 0);

  const d2 = await collect(fake.clients({ noExchange: true }), { now: fake.NOW, exchangeError: 'No Exchange.' });
  const html2 = render(d2, { tenantName: 'Contoso' });
  assert.ok(!html2.includes('id="t-recent"'));
  assert.ok(html2.includes('No Exchange.'));
  assert.equal(summary(d2).mailboxes, null);
});

test('saved reports are encrypted and can be listed, opened and deleted', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'th-rep-'));
  const key = crypto.randomBytes(32);
  let locked = false;
  const store = new ReportStore(dir, () => {
    if (locked) throw new Error('LOCKED');
    return key;
  });
  const a = store.save({ tenantId: 't1', tenantName: 'Contoso', html: '<p>secret user list</p>', summary: { users: 3 }, createdAt: 1000 });
  const b = store.save({ tenantId: 't2', tenantName: 'Fabrikam', html: '<p>two</p>', createdAt: 2000 });
  for (const f of fs.readdirSync(dir)) assert.ok(!fs.readFileSync(path.join(dir, f), 'utf8').includes('secret'), 'nothing readable on disk');
  assert.deepEqual(store.list().map((m) => m.id), [b.id, a.id], 'newest first');
  assert.equal(store.read(a.id), '<p>secret user list</p>');
  assert.throws(() => store.read('../../etc/passwd'), /NOT_FOUND/);
  locked = true;
  assert.throws(() => store.list(), /LOCKED/);
  locked = false;
  // Made with a different key (an older backup was restored): listed but can't be opened.
  const other = new ReportStore(dir, () => crypto.randomBytes(32));
  assert.ok(other.list().every((m) => m.unreadable));
  assert.throws(() => other.read(a.id), /DECRYPT_FAILED/);
  store.remove(a.id);
  assert.deepEqual(store.list().map((m) => m.id), [b.id]);
});

test('Secure Score: the newest score of the signed-in tenant, whatever order Microsoft sends', async () => {
  const { collect } = require('../src/report/collect');
  const tid = '9f3c2a1e-77b0-4c1d-8a52-1e0f4d7b0a11';
  const scores = [
    { azureTenantId: tid, createdDateTime: '2026-12-01T00:00:00Z', currentScore: 10, maxScore: 100, controlScores: [] },
    { azureTenantId: '11111111-2222-3333-4444-555555555555', createdDateTime: '2026-12-07T00:00:00Z', currentScore: 90, maxScore: 100, controlScores: [] },
    { azureTenantId: tid, createdDateTime: '2026-12-06T00:00:00Z', currentScore: 55.5, maxScore: 120, controlScores: [] },
  ];
  const graph = {
    async get(p) {
      if (p.startsWith('security/secureScores')) return { value: scores };
      if (p === 'organization') return { value: [{ id: tid, displayName: 'Contoso' }] };
      throw Object.assign(new Error('not in this test'), { status: 404 });
    },
    async all(p) {
      if (p.startsWith('security/secureScoreControlProfiles')) return [];
      throw Object.assign(new Error('not in this test'), { status: 404 });
    },
  };
  const d = await collect({ graph, exchange: null }, { tenantId: tid });
  assert.equal(d.secureScore.current, 55.5);
  assert.equal(d.secureScore.max, 120);
  assert.equal(d.secureScore.at, Date.parse('2026-12-06T00:00:00Z'));
});

test('users page: shared and room mailboxes are marked, and sign-in words never break', () => {
  const { render } = require('../src/report/render');
  const u = (id, name, upn, enabled) => ({ id, name, upn, mail: upn, enabled, guest: false, licences: [], created: 0 });
  const d = { generatedAt: Date.now(), org: { name: 'X' }, domains: [], users: [u('1', 'Amy', 'amy@x.com', true), u('2', 'Info', 'info@x.com', false), u('3', 'Board room', 'board@x.com', false)], licences: [], roles: [], groups: [], devices: [], managedDevices: [], security: {}, mailboxes: [['Info', 'info@x.com', 'Shared'], ['Board room', 'board@x.com', 'Room'], ['Amy', 'amy@x.com', 'User']].map(([name, a, type]) => ({ name, upn: a, address: a, type, aliases: [], forwardTo: '', keepCopy: false, hidden: false, litigationHold: false, archive: false, quota: '', created: 0, size: null, items: null, lastLogon: null, protocols: null, fullAccess: null })), contacts: [], mailUsers: [], mobileDevices: [], transportRules: [], inboundConnectors: [], outboundConnectors: [], dkim: [], mailChecks: [], recentMail: [], appCreds: [], domainExpiry: [], notes: {}, noteKinds: {}, checks: [] };
  const html = render(d, { tenantName: 'X', adminUpn: 'a', appVersion: '9' });
  const users = html.slice(html.indexOf('<table id="users"'), html.indexOf('</table>', html.indexOf('<table id="users"')));
  assert.match(users, /Info <span class="tag[^"]*">Shared mailbox<\/span>/);
  assert.match(users, /Board room <span class="tag[^"]*">Room mailbox<\/span>/);
  assert.doesNotMatch(users, /Amy <span class="tag/);
  assert.match(users, /<span class="nw">Allowed<\/span>/);
  assert.match(html, /1 is a shared mailbox and 1 is a room or equipment mailbox, so normally blocked from signing in\./);
});

test('Secure Score tab: every recommendation, to do and done, with ways to act on each', async () => {
  const d = await collect(fake.clients(), { now: fake.NOW });
  const s = d.secureScore;
  assert.deepEqual(s.all.map((a) => [a.id, a.state, a.gain]), [['MFARegistrationV2', 'todo', 9], ['BlockLegacyAuthentication', 'todo', 8], ['AuditLogSearch', 'done', 0], ['SelfServicePasswordReset', 'done', 0]]);
  assert.deepEqual(s.all[0].marked && [s.all[0].marked.state, s.all[0].marked.comment], ['Ignored', 'Waiting for phones'], 'the newest mark, as plain text');
  assert.equal(s.actions.length, 2, 'the Overview keeps only what is left to do');
  assert.deepEqual(Object.keys(s.history[0]).sort(), ['at', 'current', 'max', 'pct'], 'points and the maximum are kept each day');
  const html = render(d, { tenantName: 'Contoso', adminUpn: 'a', appVersion: '2.7.4' });
  const tab = html.slice(html.indexOf('id="t-securescore"'), html.indexOf('id="t-admins"'));
  assert.match(tab, /41\.5 of 120 points\. Microsoft scores 4 recommendations for this tenant: 2 done, and 2 still worth 17 points, 1 of them marked in the Defender portal/);
  assert.match(tab, /Ensure all users can complete multifactor authentication <span class="tag[^"]*">Risk accepted<\/span>/);
  assert.match(tab, new RegExp(`href="open\\?u=${encodeURIComponent('https://entra.microsoft.com/#view/Microsoft_AAD_IAM/IdentityProtectionMenuBlade/~/MfaPolicy').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`));
  assert.ok(!tab.includes('evil.example'), 'a link that is not a Microsoft page is never used');
  assert.match(tab, /href="open\?u=https%3A%2F%2Fsecurity\.microsoft\.com%2Fsecurescore%3Fviewid%3Dactions"/, 'it falls back to Secure Score in Defender');
  assert.match(tab, /href="fix\?task=org-calegacy&amp;v=/, 'legacy authentication has a PowerShell job');
  assert.doesNotMatch(tab, /href="fix\?task=org-audit/, 'the audit log is done, so no job is offered');
  assert.match(html.slice(html.indexOf('id="t-overview"'), html.indexOf('id="t-securescore"')), /<a href="#securescore">All 4 recommendations, and how to fix them<\/a>/);
});

test('Secure Score chart says when a fall came from the maximum going up', () => {
  const { scoreChart } = require('../src/report/render');
  const day = 864e5;
  const up = scoreChart([{ at: day, pct: 85, current: 100, max: 118 }, { at: 30 * day, pct: 40, current: 102, max: 257 }]);
  assert.match(up, /Points went from 100 to 102, and the maximum from 118 to 257\. The maximum went up because Microsoft added recommendations, or a new licence brought its own, so the percentage fell without any points being lost\./);
  const both = scoreChart([{ at: day, pct: 85, current: 100, max: 118 }, { at: 30 * day, pct: 30, current: 80, max: 257 }]);
  assert.match(both, /Some of the fall is 20 points lost/);
  assert.doesNotMatch(scoreChart([{ at: day, pct: 50 }, { at: 2 * day, pct: 40 }]), /Points went/, 'older reports have no points to explain with');
});

test('the Secure Score link check only lets Microsoft pages through', () => {
  const { MS_HOST } = require('../src/report/tabs/securescore');
  for (const ok of ['https://security.microsoft.com/securescore', 'https://entra.microsoft.com/#x', 'https://contoso-admin.sharepoint.com/', 'https://portal.azure.com/', 'https://admin.cloud.microsoft/']) assert.ok(MS_HOST.test(ok), ok);
  for (const bad of ['http://security.microsoft.com/', 'https://microsoft.com.evil.example/', 'https://evil.example/?https://security.microsoft.com', 'javascript:alert(1)', 'https://evilmicrosoft.com/']) assert.ok(!MS_HOST.test(bad), bad);
});

// ---- Conditional Access detail
const caPol = (displayName, users, grant, extra = {}) => ({ displayName, state: 'enabled', modifiedDateTime: new Date(fake.NOW - 10 * 864e5).toISOString(), conditions: { users, applications: { includeApplications: ['All'] }, clientAppTypes: ['all'] }, grantControls: grant, ...extra });

test('Conditional Access: an emergency account left out of every policy is fine, and each policy is described', async () => {
  const ca = [
    caPol('MFA for everyone', { includeUsers: ['All'], excludeUsers: ['u-ben'] }, { operator: 'OR', builtInControls: ['mfa'] }),
    caPol('Old report-only test', { includeUsers: ['All'] }, { operator: 'OR', builtInControls: ['block'] }, { state: 'enabledForReportingButNotEnforced', modifiedDateTime: new Date(fake.NOW - 200 * 864e5).toISOString() }),
  ];
  const d = await collect(fake.clients({ ca }), { now: fake.NOW });
  const p = d.security.caPolicies[0];
  assert.deepEqual([p.users, p.excluded, p.apps, p.controls], [['All users'], ['Ben Jones'], ['All apps'], ['MFA']]);
  const html = render(d, { tenantName: 'Contoso', adminUpn: 'a', appVersion: '2.8.0' });
  const tab = html.slice(html.indexOf('id="t-access"'), html.indexOf('id="t-admins"'));
  assert.match(tab, /Emergency access: Ben Jones, a Global Administrator left out of every policy/);
  assert.match(tab, /Old report-only test has been in report-only since/);
  assert.match(tab, /Except Ben Jones/);
  assert.equal(require('../src/report/baseline').baseline(d).find((c) => c.id === 'mfa').status, 'ok');
  assert.doesNotMatch(html.slice(html.indexOf('id="t-overview"'), html.indexOf('id="t-securescore"')), /<table id="ca"/, 'the policy table is no longer on the Overview');
});

test('Conditional Access: an admin MFA does not reach is flagged on the Overview', async () => {
  const ca = [caPol('MFA for Global Admins', { includeRoles: [fake.ROLE.GLOBAL], excludeGroups: ['g3'] }, { operator: 'OR', builtInControls: ['mfa'] })];
  const d = await collect(fake.clients({ ca }), { now: fake.NOW });
  const b = require('../src/report/baseline').baseline(d).find((c) => c.id === 'mfa');
  assert.equal(b.status, 'bad');
  assert.match(b.detail, /doesn't require MFA for 1 admin: Cara Patel \(not included in any policy that requires MFA\)/, 'the Exchange admin is not covered');
  const html = render(d, { tenantName: 'Contoso', adminUpn: 'a', appVersion: '2.8.0' });
  assert.match(html, /Emergency access: Amy Clark/, 'Amy is left out through the group, and out of every policy');
  assert.match(html, /Global Administrator \(role\)/);
});

test('Conditional Access: no emergency account is a warning, not a must-fix', async () => {
  const d = await collect(fake.clients({ ca: [caPol('MFA for everyone', { includeUsers: ['All'] }, { operator: 'OR', builtInControls: ['mfa'] })] }), { now: fake.NOW });
  assert.equal(require('../src/report/baseline').baseline(d).find((c) => c.id === 'mfa').status, 'ok');
  assert.match(render(d, { tenantName: 'C', adminUpn: 'a', appVersion: '2.8.0' }), /No emergency access account/);
});

// ---- Threats: signs of a compromised account, alerts, sharing
test('threats: two serious signs flag an account; one is worth checking; minor ones never flag', async () => {
  const d = await collect(fake.clients(), { now: fake.NOW });
  const { weigh } = require('../src/report/compromise');
  const w = weigh(d);
  const by = Object.fromEntries(w.accounts.map((a) => [a.name, a]));
  assert.equal(by['Cara Patel'].level, 'flag');
  assert.deepEqual([...new Set(by['Cara Patel'].signs.filter((s) => s.serious).map((s) => s.kind))].sort(), ['alert', 'country', 'forwardRule', 'hideRule', 'risky']);
  assert.equal(by['Ben Jones'].level, 'check', 'forwarding outside plus an admin role added is one serious sign');
  assert.ok(by['Ben Jones'].signs.some((s) => !s.serious && /Given the Global Administrator role by amy@contoso\.com/.test(s.text)), 'minor signs are shown with it');
  assert.ok(!by['Amy Clark'], "an app approved and an ordinary rule don't list Amy");
  const b = Object.fromEntries(require('../src/report/baseline').baseline(d).map((c) => [c.id, c]));
  assert.equal(b.compromised.status, 'bad');
  assert.match(b.compromised.detail, /Possibly compromised: Cara Patel \(5 serious signs\)/);
  assert.equal(b.alerts.status, 'warn');
  assert.equal(d.checks[0].text, 'Possibly compromised: Cara Patel, with two or more serious signs each.', 'first in Things to check');
});

test('threats: which inbox rules count', () => {
  const { ruleSigns } = require('../src/report/compromise');
  const r = (x) => ({ name: 'Filing', enabled: true, sendsTo: [], deletes: false, moveTo: '', markRead: false, words: [], from: [], ...x });
  const doms = ['contoso.com'];
  assert.deepEqual(ruleSigns(r({ sendsTo: ['"Boss" [SMTP:boss@contoso.com]', 'Ben Jones'] }), doms), [], 'forwarding inside the company');
  assert.deepEqual(ruleSigns(r({ sendsTo: ['[SMTP:x@sub.contoso.com]'] }), doms), [], 'a subdomain is inside');
  assert.equal(ruleSigns(r({ sendsTo: ['[SMTP:x@gmail.com]'] }), doms)[0].kind, 'forwardRule');
  assert.equal(ruleSigns(r({ deletes: true, words: ['invoice'] }), doms)[0].kind, 'hideRule');
  assert.deepEqual(ruleSigns(r({ moveTo: 'Archive' }), doms), [], 'filing into Archive on its own is ordinary');
  assert.equal(ruleSigns(r({ moveTo: 'Inbox\\RSS Feeds', markRead: true }), doms)[0].kind, 'hideRule');
  assert.equal(ruleSigns(r({ name: '.', moveTo: 'Conversation History' }), doms)[0].kind, 'hideRule', 'a meaningless name moving mail away');
});

test('threats tab, sharing tab and their links', async () => {
  const d = await collect(fake.clients(), { now: fake.NOW });
  const html = render(d, { tenantName: 'Contoso', adminUpn: 'a', appVersion: '2.8.0' });
  const tab = (id, next) => html.slice(html.indexOf(`id="t-${id}"`), html.indexOf(`id="t-${next}"`));
  const t = tab('threats', 'access');
  assert.match(t, /Cara Patel <span class="dim">cara@contoso\.com<\/span> <span class="tag[^"]*">Possibly compromised/);
  assert.match(t, /Ben Jones <span class="dim">ben@contoso\.com<\/span> <span class="tag[^"]*">Worth checking/);
  assert.match(t, /href="fix\?task=user-hacked&amp;v=%7B%22mailbox%22%3A%22cara%40contoso\.com%22%7D"/);
  assert.match(t, /href="open\?u=https%3A%2F%2Fsecurity\.microsoft\.com%2Falerts%2Fa1"/, 'alert opens in TenantHop');
  assert.match(t, /Lagos, NG/);
  assert.match(t, /Usual for this company: GB/);
  const s = tab('sharing', 'admins');
  assert.match(s, /Anyone, with links that need no sign-in <span class="tag[^"]*">Worth changing/);
  assert.match(s, /href="fix\?task=org-spsharing/);
  assert.match(s, /href="fix\?task=org-teamscheck/);
  assert.ok(!/https?:\/\/(?!www\.w3)/.test(html.replace(/<meta[^>]*>/g, '')), 'still no outside links');
});

test('threats: without Entra ID P1 the rest still counts; older reports leave the checks out', async () => {
  const d = await collect(fake.clients({ noPremium: true }), { now: fake.NOW });
  assert.equal(d.noteKinds.riskyUsers, 'licence');
  assert.equal(d.noteKinds.signInPlaces, 'licence');
  const { weigh } = require('../src/report/compromise');
  assert.equal(weigh(d).accounts.find((a) => a.name === 'Cara Patel').level, 'flag', 'the rules and alert still give two serious signs');
  // A report recorded before 2.8.0, rebuilt: none of the new calls are in the recording.
  const { recorder, replay } = require('../src/report/replay');
  const rec = recorder(fake.clients());
  await collect(rec.clients, { now: fake.NOW });
  for (const k of Object.keys(rec.tape.calls)) if (/riskyUsers|alerts_v2|directoryAudits|signIns|sharepoint\/settings|Get-InboxRule/.test(k)) delete rec.tape.calls[k];
  const old = await collect(replay(rec.tape), { now: fake.NOW });
  const ids = require('../src/report/baseline').baseline(old).map((c) => c.id);
  assert.ok(!ids.includes('compromised') && !ids.includes('alerts'), ids.join(','));
  const html = render(old, { tenantName: 'C', adminUpn: 'a', appVersion: '2.8.0' });
  assert.match(html, /made before TenantHop looked for threats/);
  assert.match(html.slice(html.indexOf(`id="t-sharing"`)), /made before TenantHop read sharing settings|Added to TenantHop after this report was made/);
});

test('threats: queries Microsoft may refuse fall back, and resolved alerts are left out', async () => {
  const audits = await fake.clients().graph.all('auditLogs/directoryAudits');
  const extra = {
    // Too complex: refuse the filter with "or" in it, answer the plain date filter.
    'auditLogs/directoryAudits': (p) => {
      if (/ or /.test(p)) throw Object.assign(new Error('Query is too complex'), { status: 400 });
      return [...audits, { activityDisplayName: 'Update user', activityDateTime: new Date(fake.NOW - 864e5).toISOString(), result: 'success', initiatedBy: { user: { userPrincipalName: 'amy@contoso.com' } }, targetResources: [{}] }];
    },
    'identityProtection/riskyUsers': (p) => {
      if (/\$filter/.test(p)) throw Object.assign(new Error('Invalid filter'), { status: 400 });
      return [{ id: 'u-cara', userPrincipalName: 'cara@contoso.com', riskLevel: 'high', riskState: 'atRisk' }, { id: 'u-amy', userPrincipalName: 'amy@contoso.com', riskLevel: 'low', riskState: 'remediated' }];
    },
    'security/alerts_v2': () => [{ id: 'x', title: 'Done with', severity: 'high', status: 'resolved', createdDateTime: new Date(fake.NOW).toISOString(), evidence: [] }],
  };
  const d = await collect(fake.clients({ extra }), { now: fake.NOW });
  assert.deepEqual(d.notes, {}, JSON.stringify(d.notes));
  assert.deepEqual(d.threats.audits.map((a) => a.kind).sort(), ['consent', 'method', 'role'], 'other events are dropped');
  assert.deepEqual(d.threats.riskyUsers.map((r) => r.upn), ['cara@contoso.com'], 'only users still at risk');
  assert.deepEqual(d.threats.alerts, [], 'resolved alerts are left out');
});

test('Conditional Access: the directory sync account and read-only roles are not admins MFA must reach', async () => {
  const ca = [caPol('MFA for admins', { includeRoles: [fake.ROLE.GLOBAL, fake.ROLE.EXCHANGE] }, { operator: 'OR', builtInControls: ['mfa'] })];
  const roles = await fake.clients().graph.all('directoryRoles?$expand=members');
  roles.push({ displayName: 'Directory Synchronization Accounts', roleTemplateId: 'd29b2b05-8046-44ba-8758-1e26182fcf32', members: [{ id: 'u-dan', displayName: 'Dan Old', '@odata.type': '#microsoft.graph.user' }] });
  roles.push({ displayName: 'Directory Readers', roleTemplateId: '88d8e3e3-8f55-4a1e-953a-9b9898b8876b', members: [{ id: 'u-amy', displayName: 'Amy Clark', '@odata.type': '#microsoft.graph.user' }] });
  const d = await collect(fake.clients({ ca, extra: { 'directoryRoles?$expand=members': () => roles } }), { now: fake.NOW });
  d.users.find((u) => u.id === 'u-dan').enabled = true;
  const { caGaps } = require('../src/report/ca');
  assert.deepEqual(caGaps(d).unprotected, [], 'neither the sync account nor Directory Readers is flagged');
});

test('every security check has a short name, a "why it matters" and an Overview column', () => {
  const { CHECKS } = require('../src/report/baseline');
  const { SHORT } = require('../src/report/overview');
  const { WHY } = require('../src/report/client');
  const win = require('fs').readFileSync(require('path').join(__dirname, '../src/renderer/overview.js'), 'utf8');
  for (const c of CHECKS) {
    assert.ok(SHORT[c.id], `overview PDF: ${c.id}`);
    assert.ok(WHY[c.id], `why it matters: ${c.id}`);
    assert.match(win, new RegExp(`\\b${c.id}: '`), `window Overview column: ${c.id}`);
  }
});
