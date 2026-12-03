'use strict';
// A made-up DNS for the mail check tests.
const zones = {
  // All good: Microsoft 365, DMARC quarantine with reports, both DKIM records.
  'good.com': { mx: [{ exchange: 'good-com.mail.protection.outlook.com', priority: 0 }], txt: [['v=spf1 include:spf.protection.outlook.com -all']] },
  '_dmarc.good.com': { txt: [['v=DMARC1; p=quarantine; rua=mailto:dmarc@good.com']] },
  'selector1._domainkey.good.com': { cname: ['selector1-good-com._domainkey.good.onmicrosoft.com'] },
  'selector2._domainkey.good.com': { cname: ['selector2-good-com._domainkey.good.onmicrosoft.com'] },
  'spf.protection.outlook.com': { txt: [['v=spf1 ip4:40.92.0.0/15 include:spfd.protection.outlook.com -all']] },
  'spfd.protection.outlook.com': { txt: [['v=spf1 ip4:51.4.72.0/24 -all']] },

  // Like we-do-doors: 12 lookups, no DMARC, no DKIM, record split over two TXT strings.
  'doors.co.uk': { mx: [{ exchange: 'doors-co-uk.mail.protection.outlook.com', priority: 0 }], txt: [['v=spf1 include:spf.protection.outlook.com include:big.example ', 'include:mailer.example a mx ~all']] },
  'big.example': { txt: [['v=spf1 include:b1.example include:b2.example include:b3.example include:b4.example ~all']] },
  'b1.example': { txt: [['v=spf1 ip4:1.1.1.1 -all']] },
  'b2.example': { txt: [['v=spf1 ip4:1.1.1.2 -all']] },
  'b3.example': { txt: [['v=spf1 ip4:1.1.1.3 -all']] },
  'b4.example': { txt: [['v=spf1 a:x.b4.example -all']] },
  'mailer.example': { txt: [['v=spf1 include:m1.example -all']] },
  'm1.example': { txt: [['v=spf1 ip4:2.2.2.2 -all']] },

  // Two SPF records, SPF without Microsoft, DMARC p=none without reports, one wrong DKIM.
  'messy.com': { mx: [{ exchange: 'messy-com.mail.protection.outlook.com', priority: 0 }], txt: [['v=spf1 include:mailer.example ~all'], ['v=spf1 ip4:3.3.3.3 -all'], ['google-site-verification=abc']] },
  '_dmarc.messy.com': { txt: [['v=DMARC1; p=none']] },
  'selector1._domainkey.messy.com': { cname: ['selector1-messy-com._domainkey.messy.onmicrosoft.com'] },
  'selector2._domainkey.messy.com': { cname: ['something.else.example'] },

  // Not Microsoft 365 at all: no DKIM complaints.
  'gsuite.com': { mx: [{ exchange: 'aspmx.l.google.com', priority: 1 }], txt: [['v=spf1 include:_spf.google.com ~all']] },
  '_spf.google.com': { txt: [['v=spf1 ip4:4.4.4.4 ~all']] },
  '_dmarc.gsuite.com': { txt: [['v=DMARC1; p=reject; rua=mailto:x@gsuite.com']] },
};

function fakeDns({ failing = [] } = {}) {
  const get = (kind) => async (name) => {
    if (failing.some((f) => name.endsWith(f))) return { ok: false, error: 'ETIMEOUT' };
    const z = zones[name];
    if (!z || !z[kind]) return { ok: false, missing: true };
    return { ok: true, records: z[kind] };
  };
  return { txt: get('txt'), mx: get('mx'), cname: get('cname') };
}

module.exports = { fakeDns, zones };
