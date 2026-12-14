'use strict';
// TenantHop main process: mail checks.
// Part of the main process; src/main.js starts it. State shared between the parts is in state.js.

const mailcheck = require('../mailcheck');
const { makeDns } = require('../dnsquery');
const State = require('./state');
const Tabs = require('./tabs');

// ---------------------------------------------------------------- mail checks

const MAILCHECK_MAX = 30;

// A tenant's mail domains: the ones saved with it (main first), then any more found in its
// newest report. The report also gives the exact DKIM values Exchange expects.
function tenantMailDomains(tenantId) {
  const t = State.vault.get(tenantId);
  let latest = null;
  try {
    latest = State.reports.latestSnapshot(tenantId);
  } catch {
    /* no reports */
  }
  const snap = latest && latest.snap;
  const list = [];
  const add = (d, from) => {
    const clean = mailcheck.cleanDomain(d);
    if (clean && !/\.onmicrosoft\.com$/.test(clean) && !list.some((x) => x.name === clean)) list.push({ name: clean, from });
  };
  for (const d of Tabs.tenantDomains(t)) add(d, 'saved');
  if (!list.length) add(t.email, 'saved'); // no domain saved: the admin email's domain
  for (const d of (snap && snap.mailDomains) || []) add(d, 'report');
  const dkim = new Map(((snap && snap.dkim) || []).map((k) => [String(k.domain).toLowerCase(), k]));
  return { domains: list, dkim, reportAt: latest ? latest.meta.createdAt : null, name: t.name };
}

async function runMailCheck({ text, tenantId, domain } = {}) {
  let domains;
  let dkim = new Map();
  let source = { from: 'typed' };
  if (tenantId) {
    const r = tenantMailDomains(tenantId);
    domains = r.domains.map((d) => d.name);
    if (domain) domains = domains.filter((d) => d === String(domain).toLowerCase());
    dkim = r.dkim;
    source = { from: 'tenant', reportAt: r.reportAt, tenantId, name: r.name, single: !!domain };
  } else {
    domains = mailcheck.parseDomains(text);
  }
  if (!domains.length) throw new Error(tenantId ? 'MAILCHECK_NO_TENANT_DOMAINS' : 'MAILCHECK_NO_DOMAINS');
  if (domains.length > MAILCHECK_MAX) throw new Error('MAILCHECK_TOO_MANY');
  const dns = makeDns();
  const results = [];
  for (const d of domains) {
    const k = dkim.get(d.toLowerCase());
    results.push(await mailcheck.checkDomain(d, dns, { dkim: k ? { enabled: k.enabled, selector1: k.selector1, selector2: k.selector2 } : null }));
  }
  return { results, source, checkedAt: Date.now(), fixesText: mailcheck.fixesText(results) };
}

Object.assign(module.exports, { runMailCheck, tenantMailDomains });
