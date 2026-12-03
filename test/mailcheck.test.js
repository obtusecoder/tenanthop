'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const mc = require('../src/mailcheck');
const { makeDns } = require('../src/dnsquery');
const { fakeDns } = require('./mailcheck-fixture');

const text = (r) => r.issues.map((i) => i.text).join('\n');

test('domain list from typed text', () => {
  assert.deepEqual(mc.parseDomains('Contoso.com, fabrikam.co.uk\nadmin@Contoso.com  https://x.org/page; nonsense'), ['contoso.com', 'fabrikam.co.uk', 'x.org']);
});

test('a domain with everything in place is OK', async () => {
  const r = await mc.checkDomain('good.com', fakeDns(), { dkim: { enabled: true, selector1: 'selector1-good-com._domainkey.good.onmicrosoft.com', selector2: 'selector2-good-com._domainkey.good.onmicrosoft.com' } });
  assert.equal(r.status, 'OK', text(r));
  assert.equal(r.mx.microsoft, true);
  assert.equal(r.spf.lookups, 2, 'include + its nested include');
  assert.deepEqual(r.fixes, []);
});

test('over the SPF limit, no DMARC, no DKIM (the Outlook.com rejections)', async () => {
  const r = await mc.checkDomain('doors.co.uk', fakeDns());
  assert.equal(r.status, 'FIX');
  assert.equal(r.spf.lookups, 12);
  assert.equal(r.spf.record.includes('include:mailer.example'), true, 'TXT split over two strings is joined');
  assert.equal(r.spf.breakdown[0].term, 'include:big.example');
  assert.equal(r.spf.breakdown[0].lookups, 6);
  assert.match(text(r), /SPF needs 12 DNS lookups; the limit is 10/);
  assert.match(text(r), /No DMARC record/);
  assert.match(text(r), /DKIM selector1 record is missing/);
  const add = r.fixes.find((f) => f.host === '_dmarc');
  assert.equal(add.action, 'ADD');
  assert.equal(add.value, 'v=DMARC1; p=none; pct=100');
  assert.ok(r.fixes.some((f) => f.action === 'REVIEW' && f.type === 'TXT'));
  assert.ok(r.fixes.some((f) => f.host === 'selector1._domainkey' && /Defender portal/.test(f.value)), 'no exact value known without a report');
});

test('two SPF records, SPF without Microsoft, wrong DKIM, DMARC monitor-only', async () => {
  const r = await mc.checkDomain('messy.com', fakeDns(), { dkim: { enabled: false, selector1: 'selector1-messy-com._domainkey.messy.onmicrosoft.com', selector2: 'selector2-messy-com._domainkey.messy.onmicrosoft.com' } });
  assert.equal(r.status, 'FIX');
  assert.match(text(r), /2 SPF records/);
  assert.match(text(r), /doesn't include Microsoft 365/);
  const spfFix = r.fixes.find((f) => f.type === 'TXT' && f.host === '@');
  assert.equal(spfFix.action, 'REPLACE');
  assert.equal(spfFix.value, 'v=spf1 include:mailer.example ip4:3.3.3.3 include:spf.protection.outlook.com -all', 'merged, strictest all, Microsoft added');
  assert.match(text(r), /monitor-only/);
  assert.match(text(r), /no reporting address/);
  assert.match(text(r), /DKIM selector2 points to the wrong place/);
  const dk = r.fixes.find((f) => f.host === 'selector2._domainkey');
  assert.deepEqual([dk.action, dk.value], ['REPLACE', 'selector2-messy-com._domainkey.messy.onmicrosoft.com']);
  assert.match(text(r), /DKIM signing is turned off/);
  assert.ok(!r.fixes.some((f) => f.host === 'selector1._domainkey'), 'selector1 is right: nothing to change');
});

test('DKIM on/off known but not the exact values: records present means just turn signing on', async () => {
  const r = await mc.checkDomain('messy.com', fakeDns(), { dkim: { enabled: false, selector1: '', selector2: '' } });
  assert.match(text(r), /records are in place but DKIM signing is turned off/);
  assert.ok(!r.fixes.some((f) => f.type === 'CNAME'), 'nothing to change in DNS when values are unknown and both exist');
});

test('a domain not on Microsoft 365 gets no DKIM complaints', async () => {
  const r = await mc.checkDomain('gsuite.com', fakeDns());
  assert.equal(r.status, 'OK', text(r));
});

test('failed DNS lookups are never reported as missing records', async () => {
  const r = await mc.checkDomain('doors.co.uk', fakeDns({ failing: ['doors.co.uk'] }));
  assert.equal(r.status, 'ERROR');
  assert.deepEqual(r.fixes, []);
  assert.match(r.error, /can't be trusted/);
  const nested = await mc.checkDomain('doors.co.uk', fakeDns({ failing: ['b3.example'] }));
  assert.equal(nested.status, 'ERROR', 'a failed lookup deep in SPF also stops the result');
});

test('SPF helpers', () => {
  assert.equal(mc.spfWithMicrosoft('v=spf1 ip4:1.2.3.4 ~all'), 'v=spf1 ip4:1.2.3.4 include:spf.protection.outlook.com ~all');
  assert.equal(mc.spfWithMicrosoft('v=spf1 include:spf.protection.outlook.com -all'), 'v=spf1 include:spf.protection.outlook.com -all');
  assert.equal(mc.mergeSpf(['v=spf1 a ~all', 'v=spf1 a mx ?all']), 'v=spf1 a mx ~all');
  assert.deepEqual(mc.parseDmarc('v=DMARC1; p=reject; rua=mailto:a@b.com'), { v: 'DMARC1', p: 'reject', rua: 'mailto:a@b.com' });
});

test('fixes as text for an email or ticket', async () => {
  const r = await mc.checkDomain('doors.co.uk', fakeDns());
  const t = mc.fixesText([r]);
  assert.ok(t.startsWith('doors.co.uk\n'));
  assert.match(t, /^ {2}ADD {2}TXT {2}_dmarc\.doors\.co\.uk\n {4}v=DMARC1; p=none; pct=100$/m);
});

test('DNS: public resolvers first, then the computer\'s own; missing is not an error', async () => {
  const calls = [];
  const mk = (name, fn, canary = true) => ({
    resolveTxt: async (n) => (calls.push(`${name}:${n}`), fn(n)),
    resolveMx: async (n) => (n === 'microsoft.com' && canary ? [{ exchange: 'microsoft-com.mail.protection.outlook.com', priority: 10 }] : []),
    resolveCname: async () => [],
  });
  const err = (code) => Object.assign(new Error(code), { code });
  const pub = mk('public', () => {
    throw err('ETIMEOUT');
  });
  const sys = mk('system', (n) => {
    if (n === 'none.com') throw err('ENOTFOUND');
    return [['v=spf1 -all']];
  });
  const dns = makeDns({ resolvers: [pub, sys] });
  assert.deepEqual(await dns.txt('a.com'), { ok: true, records: [['v=spf1 -all']] });
  assert.deepEqual(await dns.txt('none.com'), { ok: false, missing: true });
  assert.deepEqual(calls, ['public:a.com', 'system:a.com', 'system:none.com'], 'after public DNS fails once, the system DNS is used straight away');
  const down = makeDns({ resolvers: [pub, mk('system', () => { throw err('ECONNREFUSED'); })] });
  assert.deepEqual(await down.txt('a.com'), { ok: false, error: 'ECONNREFUSED' });
});

test('DNS: a network that answers "doesn\'t exist" for everything is not believed', async () => {
  const err = (code) => Object.assign(new Error(code), { code });
  const liar = { resolveTxt: async () => { throw err('ENOTFOUND'); }, resolveMx: async () => { throw err('ENOTFOUND'); }, resolveCname: async () => { throw err('ENOTFOUND'); } };
  const dns = makeDns({ resolvers: [liar, liar] });
  const r = await dns.txt('_dmarc.contoso.com');
  assert.equal(r.ok, false);
  assert.ok(!r.missing, 'not reported as missing');
  assert.match(r.error, /blocking DNS/);
  const result = await mc.checkDomain('contoso.com', dns);
  assert.equal(result.status, 'ERROR');
  assert.deepEqual(result.fixes, []);
  // A lying public resolver with an honest system one: the system one is used.
  const honest = { resolveTxt: async (n) => { if (n === 'none.com') throw err('ENOTFOUND'); return [['v=spf1 -all']]; }, resolveMx: async () => [{ exchange: 'x', priority: 1 }], resolveCname: async () => [] };
  const mixed = makeDns({ resolvers: [liar, honest] });
  assert.deepEqual(await mixed.txt('none.com'), { ok: false, missing: true });
});

test('report: mail domains are checked and problems appear in Things to check', async () => {
  const { collect } = require('../src/report/collect');
  const { render } = require('../src/report/render');
  const fake = require('./report-fixture');
  const dns = fakeDns();
  // The report fixture's mail domain is contoso.com; point it at the "doors" records.
  const aliased = { txt: (n) => dns.txt(n.replace('contoso.com', 'doors.co.uk')), mx: (n) => dns.mx(n.replace('contoso.com', 'doors.co.uk')), cname: (n) => dns.cname(n.replace('contoso.com', 'doors.co.uk')) };
  const d = await collect({ ...fake.clients(), dns: aliased }, { now: fake.NOW });
  assert.deepEqual(d.mailChecks.map((m) => m.domain), ['contoso.com'], 'onmicrosoft.com domain is skipped');
  assert.equal(d.mailChecks[0].status, 'FIX');
  const checks = d.checks.map((c) => c.text).join('\n');
  assert.match(checks, /contoso\.com: SPF needs 12 DNS lookups/);
  assert.ok(!/DKIM signing is off for/.test(checks), 'replaced by the fuller DNS check');
  const html = render(d, { tenantName: 'Contoso' });
  assert.ok(html.includes('Mail domain checks') && html.includes('Records to give the DNS host'));
});
