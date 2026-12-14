'use strict';
// Microsoft's billing: who's billed, the card on file, and whether each subscription renews by itself.

const { toMs } = require('./util');

// ---- billing

const cardText = (c) => [c.brand || (/card/i.test(c.kind) ? 'Card' : c.kind), c.last4 ? `ending ${c.last4}` : ''].filter(Boolean).join(' ');

function billingWhy(e) {
  const status = e && e.status;
  const msg = String((e && e.message) || '');
  if (status === 401 || status === 403 || /authoriz|permission|forbidden|denied/i.test(msg))
    return "This admin account can't see billing. In the Microsoft 365 admin centre, Billing, Billing accounts, give it a billing account role (Billing account reader is enough).";
  if (status === 0) return 'Could not reach Microsoft billing.';
  return msg ? `Microsoft billing replied: ${msg.slice(0, 160)}` : `Microsoft billing replied with an error (${status || 'unknown'}).`;
}

async function readBilling(billing) {
  const out = { accounts: [], profiles: [], subs: [], why: '' };
  const accounts = await billing.all('providers/Microsoft.Billing/billingAccounts');
  for (const a of accounts) {
    const p = a.properties || {};
    out.accounts.push({ id: a.id || '', name: p.displayName || a.name || '', agreement: p.agreementType || '', type: p.accountType || '', status: p.accountStatus || '', soldTo: (p.soldTo && p.soldTo.companyName) || '' });
  }
  const mca = accounts.filter((a) => /MicrosoftCustomerAgreement/i.test((a.properties || {}).agreementType || ''));
  if (!accounts.length) {
    out.why = "Microsoft shows no billing account to this admin. Usually the licences are bought through a supplier (who bills the client), or the admin has no billing role.";
    return out;
  }
  if (!mca.length) {
    const partner = out.accounts.some((a) => /Partner/i.test(a.agreement));
    out.why = partner
      ? 'Bought through a supplier: the supplier holds the billing details and sets auto-renew.'
      : "This tenant's billing account is the older kind (Microsoft Online Services Program). Microsoft doesn't share who pays or auto-renew for those; check in the admin centre.";
    return out;
  }
  const problems = [];
  for (const a of mca) {
    let profiles = [];
    try {
      profiles = await billing.all(`${a.id}/billingProfiles`);
    } catch (e) {
      if (e && e.code === 'NOT_RECORDED') throw e;
      problems.push(billingWhy(e));
    }
    for (const bp of profiles) {
      const p = bp.properties || {};
      const to = p.billTo || {};
      const profile = {
        id: String(bp.id || '').toLowerCase(),
        name: p.displayName || bp.name || '',
        billTo: to.companyName || [to.firstName, to.lastName].filter(Boolean).join(' ') || '',
        email: to.email || '',
        status: p.status || '',
        cards: [],
        cardsWhy: '',
      };
      try {
        for (const m of await billing.all(`${bp.id}/paymentMethodLinks`)) {
          const q = { ...((m.properties && m.properties.paymentMethod) || {}), ...(m.properties || {}) };
          profile.cards.push({
            kind: q.family || '',
            brand: q.paymentMethodType && !/^(none|unknown)$/i.test(q.paymentMethodType) ? String(q.paymentMethodType).replace(/^./, (c) => c.toUpperCase()) : q.displayName || '',
            last4: String(q.lastFourDigits || '').replace(/\D/g, '').slice(-4),
            expires: q.expiration || '',
            holder: q.accountHolderName || '',
            status: q.status || '',
          });
        }
      } catch (e) {
        if (e && e.code === 'NOT_RECORDED') throw e;
        profile.cardsWhy = billingWhy(e);
      }
      out.profiles.push(profile);
    }
    try {
      for (const bs of await billing.all(`${a.id}/billingSubscriptions`)) {
        const p = bs.properties || {};
        const ar = String(p.autoRenew || '');
        out.subs.push({
          id: String(bs.name || '').toLowerCase(),
          name: p.displayName || p.skuDescription || p.productType || '',
          sku: p.skuDescription || '',
          seats: p.quantity != null ? Number(p.quantity) : null,
          // How many seats it renews with: lower than seats when it's been lowered for renewal.
          renewSeats: p.renewalTermDetails && p.renewalTermDetails.quantity != null && Number.isFinite(Number(p.renewalTermDetails.quantity)) ? Number(p.renewalTermDetails.quantity) : null,
          autoRenew: /^on$/i.test(ar) ? true : /^off$/i.test(ar) ? false : null,
          status: p.status || '',
          termEnd: toMs(p.termEndDate),
          profileId: String(p.billingProfileId || '').toLowerCase(),
          profile: p.billingProfileDisplayName || '',
        });
      }
    } catch (e) {
      if (e && e.code === 'NOT_RECORDED') throw e;
      problems.push(billingWhy(e));
    }
  }
  // The profile's name, where Microsoft only gave its ID on the subscription.
  for (const x of out.subs) {
    const p = !x.profile && out.profiles.find((y) => y.id && y.id === x.profileId);
    if (p) x.profile = p.name;
  }
  out.why = problems[0] || '';
  return out;
}

// Puts auto-renew and who pays on each of the tenant's subscriptions. Microsoft's billing
// subscription is matched by its ID where it gives one, otherwise by licence name and end date.
function matchBilling(licences, subs) {
  if (!Array.isArray(subs) || !subs.length) return;
  const left = new Set(subs);
  const norm = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const sameDay = (a, b) => a && b && Math.abs(a - b) <= 36 * 3600 * 1000;
  const put = (x, b) => {
    left.delete(b);
    x.autoRenew = b.autoRenew;
    x.billedTo = b.profile || '';
    if (b.renewSeats != null) x.renewSeats = b.renewSeats;
    x.billingId = b.id;
  };
  const all = [];
  for (const l of licences || []) for (const x of l.subs || []) all.push({ l, x });
  for (const { x } of all) {
    const b = [...left].find((y) => y.id && (x.ids || []).includes(y.id));
    if (b) put(x, b);
  }
  for (const { l, x } of all) {
    if (x.billingId || x.ended) continue;
    const names = [norm(l.name), norm(l.code)].filter(Boolean);
    const like = [...left].filter((y) => sameDay(y.termEnd, x.next) && names.some((n) => n && (norm(y.name).includes(n) || n.includes(norm(y.name)) || norm(y.sku) === n)));
    const b = like.find((y) => y.seats === x.seats) || like[0];
    if (b) put(x, b);
  }
}

module.exports = { billingWhy, cardText, matchBilling, readBilling };
