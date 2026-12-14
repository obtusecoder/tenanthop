'use strict';
// Optional steps: app secrets and certificates, domain name expiry, and billing.
// collect() (report/collect.js) calls this to add its steps, in order, then runs them all.

const { billingWhy, matchBilling, readBilling } = require('../billing');
const { mapLimit } = require('../api');
const { toMs } = require('../util');

function extraSteps({ billing, billingError, data, graph, note, rdap, step }) {
  // ---------------------------------------------------------- App secrets and certificates
  // Scanners, Xero, backup tools and the like sign in to Microsoft 365 as an app, with a
  // secret or certificate that runs out after a year or two; when it does they quietly stop.
  step('apps', 'App secrets and certificates', async () => {
    const apps = await graph.all('applications?$select=id,appId,displayName,passwordCredentials,keyCredentials&$top=999');
    const out = [];
    for (const a of apps) {
      for (const [kind, list] of [
        ['secret', a.passwordCredentials || []],
        ['certificate', (a.keyCredentials || []).filter((k) => !k.usage || /verify/i.test(k.usage))],
      ]) {
        const ends = list.map((c) => ({ end: toMs(c.endDateTime), name: c.displayName || '' })).filter((c) => c.end);
        if (!ends.length) continue;
        const latest = ends.reduce((x, y) => (y.end > x.end ? y : x));
        out.push({ app: a.displayName || a.appId || 'App', appId: a.appId || '', kind, end: latest.end, name: latest.name, count: ends.length });
      }
    }
    // Single sign-on apps (SAML) have a signing certificate of their own.
    try {
      const sps = await graph.all("servicePrincipals?$select=appId,displayName,preferredTokenSigningKeyEndDateTime,accountEnabled&$filter=preferredSingleSignOnMode eq 'saml'&$top=999");
      for (const sp of sps) {
        const end = toMs(sp.preferredTokenSigningKeyEndDateTime);
        if (end && sp.accountEnabled !== false) out.push({ app: sp.displayName || sp.appId || 'App', appId: sp.appId || '', kind: 'sso', end, name: '', count: 1 });
      }
    } catch (e) {
      if (e && e.code === 'NOT_RECORDED') throw e;
      /* single sign-on certificates are a bonus */
    }
    data.appCreds = out.sort((x, y) => x.end - y.end);
  });

  // ---------------------------------------------------------- Domain names
  // When each of the tenant's domain names has to be renewed with its registrar.
  if (rdap) {
    step('domainExpiry', 'Domain names', async () => {
      const { domainsToCheck } = require('../rdap');
      const names = domainsToCheck(data.domains);
      const out = [];
      let failed = 0;
      await mapLimit(names.slice(0, 30), 4, async (domain) => {
        try {
          const r = await rdap.lookup(domain);
          out.push({ domain, expires: r.expires, registrar: r.registrar, notFound: !!r.notFound });
        } catch (e) {
          if (e && e.code === 'NOT_RECORDED') throw e;
          failed++;
          out.push({ domain, expires: null, registrar: '', failed: true });
        }
      });
      data.domainExpiry = out.sort((a, b) => (a.expires || Infinity) - (b.expires || Infinity));
      if (failed && failed === names.length) throw new Error("The domain registries couldn't be reached");
    });
  }

  // ---------------------------------------------------------- Billing
  // Who's billed, how they pay and whether each subscription renews by itself. Optional:
  // Microsoft only shares this for billing accounts on the Microsoft Customer Agreement, and
  // only with admins who have a billing role, so it never makes the report look incomplete.
  if (billing) {
    step('billing', 'Billing', async () => {
      try {
        data.billing = await readBilling(billing);
      } catch (e) {
        if (e && e.code === 'NOT_RECORDED') throw e;
        data.billing = { accounts: [], profiles: [], subs: [], why: billingWhy(e) };
      }
      matchBilling(data.licences, data.billing.subs);
    });
  } else if (billingError) {
    note('billing', billingError, 'info');
  }
}

module.exports = { extraSteps };
