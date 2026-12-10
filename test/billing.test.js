'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { recorder, replay } = require('../src/report/replay');
const { collect } = require('../src/report/collect');
const { render, summary } = require('../src/report/render');
const { snapshotOf, diff: reportDiff } = require('../src/report/changes');
const { overviewCsv } = require('../src/report/overview');
const { clients, NOW } = require('./report-fixture');

const DAY = 864e5;
const iso = (ms) => new Date(ms).toISOString();
const ACC = '/providers/Microsoft.Billing/billingAccounts/acc1';
const PROF = `${ACC}/billingProfiles/bp1`;

function billing({ autoRenew = 'Off', last4 = '4242', accounts = null, deny = false } = {}) {
  const err = (status, msg) => Object.assign(new Error(msg), { status });
  const answers = {
    'providers/Microsoft.Billing/billingAccounts': () => {
      if (deny) throw err(403, 'The client does not have authorization to perform action');
      return accounts || [{ id: ACC, name: 'acc1', properties: { displayName: 'Contoso Ltd', agreementType: 'MicrosoftCustomerAgreement', accountType: 'Business', accountStatus: 'Active', soldTo: { companyName: 'Contoso Ltd' } } }];
    },
    [`${ACC}/billingProfiles`]: () => [{ id: PROF, name: 'bp1', properties: { displayName: 'Contoso billing', billTo: { companyName: 'Contoso Ltd', email: 'accounts@contoso.example' } } }],
    [`${PROF}/paymentMethodLinks`]: () => [{ properties: { family: 'CreditCard', paymentMethodType: 'visa', lastFourDigits: last4, expiration: '03/2028', accountHolderName: 'J Smith' } }],
    [`${ACC}/billingSubscriptions`]: () => [
      // No ID in common with the directory: matched by name and end date.
      { name: 'b-spb', properties: { displayName: 'Microsoft 365 Business Premium', quantity: 5, autoRenew, status: 'Active', termEndDate: iso(NOW + 200 * DAY), billingProfileId: PROF } },
    ],
  };
  return {
    async all(p) {
      const f = answers[p];
      if (!f) throw err(404, `not in fixture: ${p}`);
      return f();
    },
    async get(p) {
      return this.all(p);
    },
  };
}

test('billing: who pays, the card and auto-renew, matched to the subscription', async () => {
  const d = await collect({ ...clients(), billing: billing() }, { now: NOW });
  assert.equal(d.billing.why, '');
  const p = d.billing.profiles[0];
  assert.equal(p.billTo, 'Contoso Ltd');
  assert.deepEqual(p.cards.map((c) => [c.brand, c.last4]), [['Visa', '4242']]);
  const spb = d.licences.find((l) => l.code === 'SPB');
  const live = spb.subs.find((x) => !x.ended);
  assert.equal(live.autoRenew, false);
  assert.equal(live.billedTo, 'Contoso billing');
  assert.equal(spb.subs.find((x) => x.ended).autoRenew, undefined, 'an ended subscription is never matched');
  const s = summary(d);
  const row = s.renewals.find((x) => x.name === spb.name);
  assert.equal(row.autoRenew, false);
  assert.equal(s.billing.profiles[0].cards[0].last4, '4242');
  assert.equal(s.billing.autoRenewOff.length, 1);
  assert.ok(!s.missing.some((m) => m.name === 'Billing'), 'billing never makes a report look incomplete');
  const html = render(d, { tenantName: 'X', adminUpn: 'a' });
  assert.match(html, /Visa ending 4242/);
  assert.match(html, /Off: ends on this date/);
  const csv = overviewCsv([{ name: 'Contoso', meta: { createdAt: NOW, summary: s } }], 'renewals', { now: NOW });
  assert.match(csv, /Microsoft 365 Business Premium.*Ends.*Off.*Contoso Ltd.*Visa ending 4242/);
  assert.match(html, /id="t-billing"/, 'billing has its own tab');
  assert.equal(s.billing.active, 1);
  assert.equal(s.billing.profiles[0].email, 'accounts@contoso.example');
  const bcsv = overviewCsv([{ name: 'Contoso', meta: { createdAt: NOW, summary: s } }, { name: 'Old', meta: { createdAt: NOW, summary: {} } }], 'billing', { now: NOW });
  assert.match(bcsv, /Contoso.*Contoso Ltd.*accounts@contoso.example.*Visa ending 4242 \(expires 03\/2028\).*Microsoft 365 Business Premium ends/);
  assert.match(bcsv, /Old.*Run a new report to read billing/);
});

test('billing: no access, older billing accounts and no billing sign-in are explained, not failures', async () => {
  const denied = await collect({ ...clients(), billing: billing({ deny: true }) }, { now: NOW });
  assert.match(denied.billing.why, /billing account role/);
  assert.ok(!summary(denied).missing.length || !summary(denied).missing.some((m) => m.name === 'Billing'));
  const old = await collect({ ...clients(), billing: billing({ accounts: [{ id: ACC, properties: { agreementType: 'MicrosoftOnlineServicesProgram' } }] }) }, { now: NOW });
  assert.match(old.billing.why, /older kind/);
  const none = await collect({ ...clients(), billing: billing({ accounts: [] }) }, { now: NOW });
  assert.match(none.billing.why, /supplier/);
  const noToken = await collect(clients(), { now: NOW, billingError: "Billing couldn't be read" });
  assert.equal(noToken.noteKinds.billing, 'info');
  assert.equal(summary(noToken).renewals.every((x) => x.autoRenew == null), true);
});

test('billing: recorded and replayed; auto-renew and card changes show in What changed', async () => {
  const c = { ...clients(), billing: billing({ autoRenew: 'On' }) };
  const rec = recorder(c);
  const d1 = await collect(rec.clients, { now: NOW });
  rec.tape.exchange = true;
  const d2 = await collect(replay(JSON.parse(JSON.stringify(rec.tape))), { now: NOW });
  assert.deepEqual(JSON.parse(JSON.stringify(summary(d2).billing)), JSON.parse(JSON.stringify(summary(d1).billing)));
  const later = await collect({ ...clients(), billing: billing({ autoRenew: 'Off', last4: '1111' }) }, { now: NOW + DAY });
  const diff = reportDiff(snapshotOf(d1), snapshotOf(later));
  const lines = diff.groups.flatMap((g) => g.items).join('\n');
  assert.match(lines, /auto-renew on → off/);
  assert.match(lines, /Visa ending 4242 → Visa ending 1111/);
});
