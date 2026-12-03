'use strict';
// DNS lookups for the mail checks. Public resolvers (Cloudflare, Google) are asked
// first so the answer is what the rest of the internet sees; if they can't be
// reached (some networks block them), the computer's own DNS is used instead.
// "Doesn't exist" and "couldn't look it up" are kept apart, so a failed lookup is
// never reported as a missing record. Some networks block outside DNS by answering
// "doesn't exist" for everything, so before a "doesn't exist" answer is believed,
// the same DNS server must be able to find a name that certainly exists.

const { Resolver } = require('dns').promises;

const MISSING = new Set(['ENOTFOUND', 'ENODATA', 'NXDOMAIN', 'NOTFOUND', 'NODATA']);
const CANARY = 'microsoft.com'; // always has MX records

function makeDns({ servers = ['1.1.1.1', '8.8.8.8'], timeout = 3000, resolvers = null } = {}) {
  let publicR;
  let systemR;
  if (resolvers) {
    [publicR, systemR] = resolvers; // tests pass stand-ins
  } else {
    publicR = new Resolver({ timeout, tries: 2 });
    publicR.setServers(servers);
    systemR = new Resolver({ timeout, tries: 2 }); // the computer's own DNS servers
  }
  let publicWorks = true; // after public DNS fails once, go straight to the system's
  const trusted = new Map(); // resolver -> Promise<boolean>: can it find a name that exists?

  function canTrust(r) {
    if (!trusted.has(r)) {
      trusted.set(
        r,
        r.resolveMx(CANARY).then(
          (mx) => Array.isArray(mx) && mx.length > 0,
          () => false
        )
      );
    }
    return trusted.get(r);
  }

  async function query(method, name) {
    const order = publicWorks ? [publicR, systemR] : [systemR];
    let last = null;
    for (const r of order) {
      try {
        return { ok: true, records: await r[method](name) };
      } catch (e) {
        if (MISSING.has(e && e.code)) {
          if (await canTrust(r)) return { ok: false, missing: true };
          last = { code: 'DNS_BLOCKED' }; // this server says nothing exists: don't believe it
        } else {
          last = e;
        }
        if (r === publicR) publicWorks = false;
      }
    }
    const code = (last && (last.code || last.message)) || 'lookup failed';
    return { ok: false, error: code === 'DNS_BLOCKED' ? 'the DNS server answers "doesn\'t exist" for everything, so this network may be blocking DNS' : code };
  }

  return {
    txt: (name) => query('resolveTxt', name),
    mx: (name) => query('resolveMx', name),
    cname: (name) => query('resolveCname', name),
  };
}

module.exports = { makeDns };
