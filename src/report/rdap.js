'use strict';
// When a domain name's registration runs out, from the public domain registries (RDAP, the
// modern replacement for WHOIS). rdap.org sends each request on to the right registry,
// Nominet for .uk names included. Read-only and needs no sign-in.

// Two-part endings people register under (contoso.co.uk), so the registered name is found.
const TWO_PART = new Set([
  'co.uk', 'org.uk', 'me.uk', 'ltd.uk', 'plc.uk', 'net.uk', 'sch.uk', 'ac.uk', 'gov.uk', 'nhs.uk',
  'com.au', 'net.au', 'org.au', 'co.nz', 'org.nz', 'co.za', 'com.br', 'co.in', 'co.jp', 'com.sg', 'com.hk', 'co.ie', 'com.mt',
]);

/** The name that's registered, for a domain or one of its subdomains: mail.contoso.co.uk → contoso.co.uk */
function registered(domain) {
  const parts = String(domain || '').toLowerCase().replace(/\.$/, '').split('.').filter(Boolean);
  if (parts.length < 2) return '';
  const two = parts.slice(-2).join('.');
  return TWO_PART.has(two) ? parts.slice(-3).join('.') : two;
}

/** Domains worth checking: the tenant's own, not Microsoft's onmicrosoft.com ones, each once. */
function domainsToCheck(domains) {
  const out = new Set();
  for (const d of domains || []) {
    const name = typeof d === 'string' ? d : d && d.name;
    if (!name || /\.onmicrosoft\.(com|de|us)$|\.mail\.onmicrosoft\.com$/i.test(name)) continue;
    if (d && d.verified === false) continue;
    const r = registered(name);
    if (r && r.includes('.') && r.split('.').length <= 3) out.add(r);
  }
  return [...out].sort();
}

function makeRdap(fetchFn, { base = 'https://rdap.org/domain/' } = {}) {
  return {
    /** { expires: ms|null, registrar: string } for a registered domain name. */
    async lookup(domain) {
      const res = await fetchFn(`${base}${encodeURIComponent(domain)}`, { headers: { Accept: 'application/rdap+json, application/json' }, redirect: 'follow' });
      if (res.status === 404) return { expires: null, registrar: '', notFound: true };
      if (!res.ok) throw Object.assign(new Error(`The domain registry replied ${res.status}`), { status: res.status });
      const j = await res.json();
      const ev = (j.events || []).find((e) => /expiration/i.test(e.eventAction || ''));
      const at = ev ? Date.parse(ev.eventDate) : NaN;
      let registrar = '';
      for (const e of j.entities || []) {
        if ((e.roles || []).includes('registrar')) {
          const fn = ((e.vcardArray && e.vcardArray[1]) || []).find((x) => x[0] === 'fn');
          registrar = (fn && fn[3]) || e.handle || '';
        }
      }
      return { expires: Number.isFinite(at) ? at : null, registrar: String(registrar).slice(0, 120) };
    },
  };
}

module.exports = { makeRdap, registered, domainsToCheck };
