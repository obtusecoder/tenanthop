'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const mc = require('../src/mailcheck');
const { makeDns } = require('../src/dnsquery');
const { fakeDns, fakeDnsWith } = require('./mailcheck-fixture');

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
  assert.ok(r.actions.every((a) => a.level === 'fix'), 'everything here is a must-fix');
  const over = r.actions.find((a) => /12 DNS lookups/.test(a.problem));
  assert.equal(over.change.action, 'REVIEW');
  assert.match(over.how, /needs a person to decide/);
  const dmarc = r.actions.find((a) => a.change && a.change.host === '_dmarc');
  assert.deepEqual([dmarc.change.action, dmarc.change.value], ['ADD', 'v=DMARC1; p=none; rua=mailto:dmarc-reports@doors.co.uk']);
  assert.match(dmarc.how, /create that address/);
  const dk = r.actions.filter((a) => /two DKIM records are missing/.test(a.problem));
  assert.equal(dk.length, 1, 'one action for both missing records');
  assert.ok(dk[0].change === null, 'no made-up record value without a report');
  assert.equal(dk[0].portal, 'dkim');
  assert.match(dk[0].steps.join(' '), /Create DKIM keys/);
});

test('two SPF records, SPF without Microsoft, wrong DKIM, DMARC monitor-only', async () => {
  const r = await mc.checkDomain('messy.com', fakeDns(), { dkim: { enabled: false, selector1: 'selector1-messy-com._domainkey.messy.onmicrosoft.com', selector2: 'selector2-messy-com._domainkey.messy.onmicrosoft.com' } });
  assert.equal(r.status, 'FIX');
  const spf = r.actions.filter((a) => a.change && a.change.type === 'TXT' && a.change.host === '@');
  assert.equal(spf.length, 1, 'one replacement record covers every SPF problem');
  assert.match(spf[0].problem, /2 SPF records.*doesn't include Microsoft 365/);
  assert.equal(spf[0].change.value, 'v=spf1 include:mailer.example ip4:3.3.3.3 include:spf.protection.outlook.com -all', 'merged, strictest all, Microsoft added');
  assert.match(spf[0].how, /Delete every SPF record/);
  const dk = r.actions.find((a) => a.change && a.change.host === 'selector2._domainkey');
  assert.deepEqual([dk.level, dk.change.action, dk.change.value], ['fix', 'REPLACE', 'selector2-messy-com._domainkey.messy.onmicrosoft.com']);
  assert.ok(!r.actions.some((a) => a.change && a.change.host === 'selector1._domainkey'), 'selector1 is right: nothing to change');
  assert.ok(r.actions.some((a) => /DKIM signing is turned off/.test(a.problem) && /First add the DKIM records/.test(a.how)));
  // DMARC p=none, no reports: two recommended steps, in order.
  const rec = r.actions.filter((a) => a.level === 'recommended');
  assert.equal(rec.length, 2);
  assert.equal(rec[0].change.value, 'v=DMARC1; p=none; rua=mailto:dmarc-reports@messy.com', 'step 1: reports');
  assert.equal(rec[1].change.value, 'v=DMARC1; p=quarantine; rua=mailto:dmarc-reports@messy.com', 'step 2: quarantine');
  assert.match(rec[1].how, /after the change above/);
  // Must-fix comes before recommended.
  const firstRec = r.actions.findIndex((a) => a.level === 'recommended');
  assert.ok(r.actions.slice(0, firstRec).every((a) => a.level === 'fix'));
});

test('only recommended changes: status WARN, and each one says exactly what to change', async () => {
  const dns = fakeDns();
  const extra = {
    'warn.com': { mx: [{ exchange: 'warn-com.mail.protection.outlook.com', priority: 0 }], txt: [['v=spf1 include:spf.protection.outlook.com ?all']] },
    '_dmarc.warn.com': { txt: [['v=DMARC1; p=quarantine; pct=50; rua=mailto:x@warn.com']] },
    'selector1._domainkey.warn.com': { cname: ['a'] },
    'selector2._domainkey.warn.com': { cname: ['b'] },
  };
  const get = (kind) => async (n) => (extra[n] && extra[n][kind] ? { ok: true, records: extra[n][kind] } : dns[kind](n));
  const r = await mc.checkDomain('warn.com', { txt: get('txt'), mx: get('mx'), cname: get('cname') });
  assert.equal(r.status, 'WARN');
  const recs = r.actions.filter((a) => a.level !== 'note');
  assert.ok(recs.every((a) => a.level === 'recommended' && a.change), 'every recommendation has a record');
  assert.ok(r.actions.some((a) => a.level === 'note' && a.portal === 'dkim'), 'says where to check DKIM signing without a report');
  assert.deepEqual(recs.map((a) => a.change.value), ['v=spf1 include:spf.protection.outlook.com ~all', 'v=DMARC1; p=quarantine; rua=mailto:x@warn.com']);
});

test('DKIM on/off known but not the exact values: records present means just turn signing on', async () => {
  const r = await mc.checkDomain('messy.com', fakeDns(), { dkim: { enabled: false, selector1: '', selector2: '' } });
  const off = r.actions.find((a) => /DKIM signing is turned off/.test(a.problem));
  assert.match(off.how, /records are already in place/);
  assert.ok(!r.actions.some((a) => a.change && a.change.type === 'CNAME'), 'nothing to change in DNS when values are unknown and both exist');
});

test('a Google Workspace domain with its DKIM record is OK, and no Microsoft 365 DKIM is asked for', async () => {
  const r = await mc.checkDomain('gsuite.com', fakeDns());
  assert.equal(r.status, 'OK', text(r));
  assert.equal(r.mx.provider, 'Google Workspace');
  assert.deepEqual(r.dkim.rows.map((x) => [x.name, x.state]), [['google._domainkey', 'ok']]);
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
  assert.equal(mc.spfWithAll('v=spf1 a ?all', '~all'), 'v=spf1 a ~all');
  assert.equal(mc.dmarcWith('v=DMARC1; p=none; pct=50', { p: 'quarantine', pct: null, rua: 'mailto:a@b.c' }), 'v=DMARC1; p=quarantine; rua=mailto:a@b.c');
  assert.deepEqual(mc.parseDmarc('v=DMARC1; p=reject; rua=mailto:a@b.com'), { v: 'DMARC1', p: 'reject', rua: 'mailto:a@b.com' });
});

test('fixes as text for an email or ticket', async () => {
  const r = await mc.checkDomain('doors.co.uk', fakeDns());
  const t = mc.fixesText([r]);
  assert.ok(t.startsWith('doors.co.uk\n'));
  assert.match(t, /^ {2}\d\. MUST FIX: There's no DMARC record.*\n {5}ADD TXT record {2}_dmarc\.doors\.co\.uk\n {5}v=DMARC1; p=none; rua=mailto:dmarc-reports@doors\.co\.uk$/m);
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
  assert.ok(html.includes('Mail domain checks') && html.includes('Do them in this order'));
});

test('a provider TenantHop does not know: DKIM is not checked, and the screen and report say why', async () => {
  const r = await mc.checkDomain('isp.example', fakeDns());
  assert.equal(r.status, 'OK', text(r));
  assert.equal(r.dkim.checked, false);
  assert.match(r.dkim.note, /goes through smallisp\.net, and TenantHop doesn't know its DKIM record names/);
  assert.ok(!r.actions.some((a) => /DKIM/.test(a.problem)), 'no DKIM complaints');
  const yahoo = await mc.checkDomain('yahoo.example', fakeDns());
  assert.match(yahoo.dkim.note, /goes through Yahoo,/, 'named, not yahoodns.net');
  const keyed = await mc.checkDomain('keyed.example', fakeDns());
  assert.deepEqual(keyed.dkim.rows.map((x) => [x.name, x.state]), [['default._domainkey', 'ok']], 'found under a common name');
  const { render } = require('../src/report/render');
  const d = { generatedAt: Date.now(), org: { name: 'X' }, domains: [], users: [], licences: [], roles: [], groups: [], devices: [], managedDevices: [], security: {}, mailboxes: [], contacts: [], mailUsers: [], mobileDevices: [], transportRules: [], inboundConnectors: [], outboundConnectors: [], dkim: [], mailChecks: [r], recentMail: [], appCreds: [], domainExpiry: [], notes: {}, noteKinds: {}, checks: [] };
  const html = render(d, { tenantName: 'X', adminUpn: 'a', appVersion: '9' });
  assert.match(html, /DKIM wasn(?:'|&#39;)t checked: this domain&#39;s mail goes through smallisp\.net/);
  assert.doesNotMatch(html.slice(html.indexOf('isp.example')), /DKIM selector1/);
});

test('mail checks saved before providers were known still show the same', () => {
  const old = { domain: 'a.com', mailHost: 'mailbox.org', dkim: { selector1: '', selector2: '', checked: false } };
  assert.match(mc.dkimView(old).note, /goes through mailbox\.org/);
  const m365 = { domain: 'b.com', dkim: { selector1: 'x', selector2: '', expected: null } };
  assert.deepEqual(mc.dkimView(m365).rows.map((r) => r.state), ['ok', 'missing']);
});

test('mailbox.org with no DKIM: each record to add, with its value', async () => {
  const r = await mc.checkDomain('mbo.org.uk', fakeDns());
  assert.equal(r.status, 'FIX');
  const adds = r.actions.filter((a) => a.change && a.change.type === 'CNAME');
  assert.deepEqual(adds.map((a) => [a.level, a.change.host, a.change.value]), [1, 2, 3, 4].map((n) => ['fix', `MBO000${n}._domainkey`, `mbo000${n}._domainkey.mailbox.org`]));
  assert.match(adds[0].problem, /mail goes through mailbox\.org/);
  assert.ok(r.actions.some((a) => a.level === 'note' && /check DKIM is turned on in mailbox\.org/.test(a.problem)));
  assert.ok(!r.actions.some((a) => /Microsoft 365/.test(a.problem)), 'nothing about Microsoft 365');
});

test('Tuta with one of two records: the other is recommended; SPF gets Tuta added', async () => {
  const r = await mc.checkDomain('tuta.example', fakeDns());
  const s2 = r.actions.find((a) => a.change && a.change.host === 's2._domainkey');
  assert.deepEqual([s2.level, s2.change.value], ['recommended', 's2.domainkey.tutanota.de']);
  assert.match(s2.problem, /signs with the other one for now/);
  assert.ok(!r.actions.some((a) => a.level === 'note' && /turned on/.test(a.problem)), 'DKIM is clearly on already');
  const spf = r.actions.find((a) => a.change && a.change.host === '@');
  assert.match(spf.problem, /SPF doesn't include Tuta/);
  assert.equal(spf.change.value, 'v=spf1 ip4:6.6.6.6 include:spf.tutanota.de -all');
});

test('iCloud: a record pointing elsewhere is fixed, and a missing SPF uses iCloud\'s include', async () => {
  const r = await mc.checkDomain('icloud.example', fakeDns());
  const dk = r.actions.find((a) => a.change && a.change.host === 'sig1._domainkey');
  assert.deepEqual([dk.level, dk.change.action, dk.change.value], ['fix', 'REPLACE', 'sig1.dkim.icloud.example.at.icloudmailadmin.com']);
  const spf = r.actions.find((a) => a.change && a.change.host === '@');
  assert.equal(spf.change.value, 'v=spf1 include:icloud.com -all');
  assert.deepEqual(r.dkim.rows.map((x) => x.state), ['wrong']);
});

test('Proton: values differ per domain, so it says where to copy them from', async () => {
  const r = await mc.checkDomain('proton.example', fakeDns());
  const dk = r.actions.filter((a) => /DKIM/.test(a.problem));
  assert.equal(dk.length, 1, 'one action for the three records');
  assert.equal(dk[0].change, null, 'no made-up values');
  assert.match(dk[0].problem, /protonmail\._domainkey, protonmail2\._domainkey and protonmail3\._domainkey are missing/);
  assert.match(dk[0].how, /Domain names, Review, then the DKIM tab/);
});

test('Zoho: the record is found under one of the usual names', async () => {
  const r = await mc.checkDomain('zoho.example', fakeDns());
  assert.equal(r.status, 'OK', text(r));
  assert.deepEqual(r.dkim.rows.map((x) => [x.name, x.provider]), [['zmail._domainkey', 'Zoho Mail']]);
});

test('a provider SPF allows to send but the MX does not point to is checked too, as recommended', async () => {
  const r = await mc.checkDomain('good.com', require('./mailcheck-fixture').fakeDnsWith({ 'good.com': { mx: [{ exchange: 'good-com.mail.protection.outlook.com', priority: 0 }], txt: [['v=spf1 include:spf.protection.outlook.com include:_spf.google.com -all']] } }), { dkim: { enabled: true, selector1: 'selector1-good-com._domainkey.good.onmicrosoft.com', selector2: 'selector2-good-com._domainkey.good.onmicrosoft.com' } });
  const g = r.actions.find((a) => /Google Workspace/.test(a.problem));
  assert.equal(g.level, 'recommended');
  assert.match(g.problem, /SPF allows Google Workspace to send/);
  assert.deepEqual(r.dkim.providers, ['Microsoft 365', 'Google Workspace']);
});

test('the mail provider is named from its MX host', () => {
  assert.equal(mc.mailHostOf(['mxext1.mailbox.org', 'mxext2.mailbox.org']), 'mailbox.org');
  assert.equal(mc.mailHostOf(['mx1.example.co.uk.']), 'example.co.uk');
  assert.equal(mc.mailHostOf(['aspmx.l.google.com']), 'google.com');
  assert.equal(mc.mailHostOf([]), '');
});

test('rebuilding a report made before a provider was checked: no failure, and it says to run the report again', async () => {
  const { recorder, replay } = require('../src/report/replay');
  const { fakeDnsWith } = require('./mailcheck-fixture');
  const dkim = { enabled: true, selector1: 'selector1-mixed-com._domainkey.mixed.onmicrosoft.com', selector2: 'selector2-mixed-com._domainkey.mixed.onmicrosoft.com' };
  const dns = fakeDnsWith({
    'mixed.com': { mx: [{ exchange: 'mixed-com.mail.protection.outlook.com', priority: 0 }], txt: [['v=spf1 include:spf.protection.outlook.com include:_spf.google.com -all']] },
    'selector1._domainkey.mixed.com': { cname: [dkim.selector1] },
    'selector2._domainkey.mixed.com': { cname: [dkim.selector2] },
    'isp2.example': { mx: [{ exchange: 'mx.smallisp.net', priority: 10 }], txt: [['v=spf1 -all']] },
  });
  const rec = recorder({ dns });
  await mc.checkDomain('mixed.com', rec.clients.dns, { dkim });
  await mc.checkDomain('isp2.example', rec.clients.dns);
  // What a report from 2.7.0 recorded: none of the newer DKIM lookups.
  for (const k of Object.keys(rec.tape.calls)) if (/google\._domainkey|_domainkey\.isp2\.example/.test(k) && !/selector[12]\./.test(k)) delete rec.tape.calls[k];
  const r = await mc.checkDomain('mixed.com', replay(rec.tape).dns, { dkim });
  assert.notEqual(r.status, 'ERROR');
  assert.deepEqual(r.dkim.rows.map((x) => x.provider), ['Microsoft 365', 'Microsoft 365']);
  assert.ok(r.actions.some((a) => a.level === 'note' && /made before TenantHop checked DKIM records for Google Workspace\. Run the report again/.test(a.problem)));
  const u = await mc.checkDomain('isp2.example', replay(rec.tape).dns);
  assert.match(u.dkim.note, /made before TenantHop checked DKIM records here/);
});

test('a domain with no MX and no known sender: no DKIM lookups under common names', async () => {
  const asked = [];
  const dns = fakeDnsWith({ 'parked.example': { txt: [['v=spf1 -all']] } });
  const spy = { mx: dns.mx, txt: (n) => (asked.push(n), dns.txt(n)), cname: (n) => (asked.push(n), dns.cname(n)) };
  const r = await mc.checkDomain('parked.example', spy);
  assert.ok(!asked.some((n) => n.includes('_domainkey.') && !/selector[12]/.test(n)), asked.join(', '));
  assert.match(r.dkim.note, /no MX record/);
});
