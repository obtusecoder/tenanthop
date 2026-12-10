'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { collect } = require('../src/report/collect');
const { summary, render } = require('../src/report/render');
const { recorder, replay } = require('../src/report/replay');
const { makeRdap, registered, domainsToCheck } = require('../src/report/rdap');
const { overviewCsv } = require('../src/report/overview');
const { clients, NOW } = require('./report-fixture');

const DAY = 864e5;
const iso = (ms) => new Date(ms).toISOString();

test('domain names: the registered name, onmicrosoft left out, expiry from the registry', async () => {
  assert.equal(registered('mail.contoso.co.uk'), 'contoso.co.uk');
  assert.equal(registered('Contoso.COM.'), 'contoso.com');
  assert.deepEqual(domainsToCheck([{ name: 'contoso.com' }, { name: 'contoso.onmicrosoft.com' }, { name: 'shop.contoso.com' }, { name: 'x.org', verified: false }]), ['contoso.com']);
  const fetchFn = async (url) => {
    if (url.endsWith('gone.com')) return { status: 404, ok: false };
    return {
      status: 200,
      ok: true,
      json: async () => ({ events: [{ eventAction: 'registration', eventDate: '2010-01-01T00:00:00Z' }, { eventAction: 'expiration', eventDate: '2027-01-20T00:00:00Z' }], entities: [{ roles: ['registrar'], vcardArray: ['vcard', [['fn', {}, 'text', 'Tucows Domains Inc.']]] }] }),
    };
  };
  const r = makeRdap(fetchFn);
  assert.deepEqual(await r.lookup('contoso.com'), { expires: Date.parse('2027-01-20T00:00:00Z'), registrar: 'Tucows Domains Inc.' });
  assert.equal((await r.lookup('gone.com')).notFound, true);
});

test('coming up: app sign-ins, domains, unused seats and a card that runs out before a renewal', async () => {
  const rdap = { lookup: async (d) => ({ expires: NOW + 20 * DAY, registrar: 'Tucows' }) };
  const ACC = '/providers/Microsoft.Billing/billingAccounts/a';
  const PROF = `${ACC}/billingProfiles/p`;
  const answers = {
    'providers/Microsoft.Billing/billingAccounts': [{ id: ACC, properties: { agreementType: 'MicrosoftCustomerAgreement', displayName: 'Contoso' } }],
    [`${ACC}/billingProfiles`]: [{ id: PROF, properties: { displayName: 'Contoso', billTo: { companyName: 'Contoso Ltd' } } }],
    [`${PROF}/paymentMethodLinks`]: [{ properties: { family: 'CreditCard', paymentMethodType: 'visa', lastFourDigits: '4242', expiration: '01/2027' } }],
    [`${ACC}/billingSubscriptions`]: [{ name: 's', properties: { displayName: 'Microsoft 365 Business Premium', quantity: 5, autoRenew: 'On', status: 'Active', termEndDate: iso(Date.UTC(2027, 2, 1)), billingProfileId: PROF } }],
  };
  const billing = { all: async (p) => answers[p], get: async (p) => answers[p] };
  const c = { ...clients(), rdap, billing };
  const rec = recorder(c);
  const d = await collect(rec.clients, { now: NOW });
  assert.ok(d.appCreds.some((x) => x.app === 'Scan to email' && x.kind === 'secret'));
  assert.ok(d.appCreds.some((x) => x.kind === 'sso'));
  assert.equal(d.domainExpiry[0].domain, 'contoso.com');
  assert.ok(d.checks.some((x) => /App sign-ins? runs? out within 30 days: .*Scan to email/.test(x.text)), 'a check for the secret running out');
  assert.ok(d.checks.some((x) => /Domain name to renew with the registrar: contoso.com/.test(x.text)));
  const s = summary(d);
  const kinds = new Set(s.comingUp.map((x) => x.kind));
  for (const k of ['app', 'domain', 'seats', 'card']) assert.ok(kinds.has(k), k);
  const card = s.comingUp.find((x) => x.kind === 'card');
  assert.equal(card.at, Date.UTC(2027, 1, 1) - 1, 'the end of the card\'s month');
  assert.equal(card.before.name, 'Microsoft 365 Business Premium', 'runs out before the renewal it pays for');
  const html = render(d, { tenantName: 'Contoso', adminUpn: 'a' });
  assert.match(html, /App secrets and certificates/);
  assert.match(html, /renew by .*Tucows/);
  // Rebuilt from the saved data, the same.
  rec.tape.exchange = true;
  const again = summary(await collect(replay(JSON.parse(JSON.stringify(rec.tape))), { now: NOW }));
  assert.deepEqual(again.comingUp, s.comingUp);
  const csv = overviewCsv([{ name: 'Contoso', meta: { createdAt: NOW, summary: s } }], 'comingup', { now: NOW });
  assert.match(csv, /Contoso.*Scan to email: its secret runs out.*App sign-in/);
});

test('monthly client summary: month, costs, decisions and what is coming up', async () => {
  const { renderClient } = require('../src/report/client');
  const d = await collect({ ...clients(), rdap: { lookup: async () => ({ expires: NOW + 20 * DAY, registrar: 'Tucows' }) } }, { now: NOW });
  const s = summary(d);
  s.billing = { read: true, profiles: [], autoRenewOff: [{ name: 'Exchange Online (Plan 1)', at: NOW + 30 * DAY, seats: 1 }] };
  const html = renderClient({ tenantName: 'Contoso', createdAt: NOW, summary: s }, { prices: { 'Microsoft 365 Business Premium': 18.1 }, now: NOW, month: { label: 'November 2026', since: NOW - 30 * DAY, groups: [{ title: 'Users', n: 1, items: ['Added: Ana Ruiz'] }], count: 1 } });
  assert.match(html, /Monthly Microsoft 365 summary, November 2026/);
  assert.match(html, /licences cost about <b>£90\.50<\/b> a month/);
  assert.match(html, /For you to decide/);
  assert.match(html, /paid for but not used \(£18\.10 a month\)/);
  assert.match(html, /set not to renew/);
  assert.match(html, /Coming up/);
  assert.match(html, /contoso\.com has to be renewed by/);
  assert.match(html, /Added: Ana Ruiz/);
  // Without prices or a month it's the ordinary summary.
  const plain = renderClient({ tenantName: 'Contoso', createdAt: NOW, summary: s }, { now: NOW });
  assert.doesNotMatch(plain, /Monthly|a month\./);
});

test('unused seats: says when they have already been lowered for renewal', async () => {
  const ACC = '/providers/Microsoft.Billing/billingAccounts/a';
  const PROF = `${ACC}/billingProfiles/p`;
  const make = (renew) => {
    const answers = {
      'providers/Microsoft.Billing/billingAccounts': [{ id: ACC, properties: { agreementType: 'MicrosoftCustomerAgreement' } }],
      [`${ACC}/billingProfiles`]: [{ id: PROF, properties: { displayName: 'Contoso' } }],
      [`${PROF}/paymentMethodLinks`]: [],
      // The fixture's Business Premium: 5 seats, 4 in use, renewing in 200 days.
      [`${ACC}/billingSubscriptions`]: [{ name: 's', properties: { displayName: 'Microsoft 365 Business Premium', quantity: 5, autoRenew: 'On', status: 'Active', termEndDate: iso(NOW + 200 * DAY), billingProfileId: PROF, ...(renew == null ? {} : { renewalTermDetails: { quantity: renew } }) } }],
    };
    return { all: async (p) => answers[p], get: async (p) => answers[p] };
  };
  const seats = async (renew) => summary(await collect({ ...clients(), billing: make(renew) }, { now: NOW })).comingUp.find((x) => x.kind === 'seats');
  const notKnown = await seats(null);
  assert.equal(notKnown.lowered, null);
  assert.match(notKnown.text, /^1 unused .*: lower the number before it renews/);
  const same = await seats(5);
  assert.equal(same.lowered, 0);
  assert.match(same.text, /lower the number before it renews/);
  const done = await seats(4);
  assert.equal(done.lowered, 1);
  assert.equal(done.renewSeats, 4);
  assert.match(done.text, /is lowered for renewal: 1 seat fewer, so the 1 unused goes when it renews/);
  // The client summary says it's in hand instead of asking.
  const { renderClient } = require('../src/report/client');
  const d = await collect({ ...clients(), billing: make(4) }, { now: NOW });
  const s = summary(d);
  s.comingUp = s.comingUp.map((x) => (x.kind === 'seats' ? { ...x, at: NOW + 20 * DAY } : x));
  const html = renderClient({ tenantName: 'Contoso', createdAt: NOW, summary: s }, { now: NOW });
  assert.doesNotMatch(html, /paid for but not used/);
  assert.match(html, /removed when it renews/);
});

test('checks a tenant\'s licences don\'t cover are left out, and come back when they do', async () => {
  const { baseline } = require('../src/report/baseline');
  const without = await collect(clients({ noPremium: true }), { now: NOW });
  assert.equal(without.noteKinds.signins, 'licence');
  const ids = baseline(without).map((b) => b.id);
  assert.ok(!ids.includes('staleUsers') && !ids.includes('staleGuests'), 'no Entra ID P1: not shown at all');
  assert.ok(!baseline(without).some((b) => b.status === 'na'));
  const withP1 = baseline(await collect(clients(), { now: NOW })).map((b) => b.id);
  assert.ok(withP1.includes('staleUsers') && withP1.includes('staleGuests'), 'with it: shown');
  // A part that couldn't be read for another reason still says so.
  const failed = { ...without, noteKinds: { ...without.noteKinds, signins: 'permission' } };
  assert.equal(baseline(failed).find((b) => b.id === 'staleUsers').status, 'unknown');
});
