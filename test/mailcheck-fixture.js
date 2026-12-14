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

  // Google Workspace, with its DKIM record in place.
  'gsuite.com': { mx: [{ exchange: 'aspmx.l.google.com', priority: 1 }], txt: [['v=spf1 include:_spf.google.com ~all']] },
  '_spf.google.com': { txt: [['v=spf1 ip4:4.4.4.4 ~all']] },
  '_dmarc.gsuite.com': { txt: [['v=DMARC1; p=reject; rua=mailto:x@gsuite.com']] },
  'google._domainkey.gsuite.com': { txt: [['v=DKIM1; k=rsa; p=MIIBIjANBgkq']] },

  // mailbox.org with no DKIM at all: four records to add, values known.
  'mbo.org.uk': { mx: [{ exchange: 'mxext1.mailbox.org', priority: 10 }, { exchange: 'mxext2.mailbox.org', priority: 10 }], txt: [['v=spf1 include:mailbox.org ~all']] },
  'mailbox.org': { txt: [['v=spf1 ip4:5.5.5.5 ~all']] },
  '_dmarc.mbo.org.uk': { txt: [['v=DMARC1; p=quarantine; rua=mailto:d@mbo.org.uk']] },

  // Tuta with one of its two records, and SPF without Tuta.
  'tuta.example': { mx: [{ exchange: 'mail.tutanota.de', priority: 10 }], txt: [['v=spf1 ip4:6.6.6.6 -all']] },
  '_dmarc.tuta.example': { txt: [['v=DMARC1; p=reject; rua=mailto:d@tuta.example']] },
  's1._domainkey.tuta.example': { cname: ['s1.domainkey.tutanota.de'] },

  // iCloud with its record pointing somewhere else; no SPF.
  'icloud.example': { mx: [{ exchange: 'mx01.mail.icloud.com', priority: 10 }], txt: [] },
  '_dmarc.icloud.example': { txt: [['v=DMARC1; p=none; rua=mailto:d@icloud.example']] },
  'sig1._domainkey.icloud.example': { cname: ['sig1.dkim.other.example.at.icloudmailadmin.com'] },

  // Proton with none of its records: values are per domain, so no made-up values.
  'proton.example': { mx: [{ exchange: 'mail.protonmail.ch', priority: 10 }], txt: [['v=spf1 include:_spf.protonmail.ch ~all']] },
  '_spf.protonmail.ch': { txt: [['v=spf1 ip4:7.7.7.7 ~all']] },
  '_dmarc.proton.example': { txt: [['v=DMARC1; p=quarantine; rua=mailto:d@proton.example']] },

  // Zoho with the key under a name chosen in Zoho: found under one of the usual names.
  'zoho.example': { mx: [{ exchange: 'mx.zoho.eu', priority: 10 }], txt: [['v=spf1 include:zoho.eu ~all']] },
  'zoho.eu': { txt: [['v=spf1 ip4:8.8.8.8 ~all']] },
  '_dmarc.zoho.example': { txt: [['v=DMARC1; p=quarantine; rua=mailto:d@zoho.example']] },
  'zmail._domainkey.zoho.example': { txt: [['v=DKIM1; k=rsa; p=MIGfMA0GCSq']] },

  // A provider TenantHop doesn't know, and one (Yahoo) with no DKIM for your own domain.
  'isp.example': { mx: [{ exchange: 'mx.smallisp.net', priority: 10 }], txt: [['v=spf1 ip4:9.9.9.9 -all']] },
  '_dmarc.isp.example': { txt: [['v=DMARC1; p=reject; rua=mailto:d@isp.example']] },
  'keyed.example': { mx: [{ exchange: 'mx.smallisp.net', priority: 10 }], txt: [['v=spf1 ip4:9.9.9.9 -all']] },
  '_dmarc.keyed.example': { txt: [['v=DMARC1; p=reject; rua=mailto:d@keyed.example']] },
  'default._domainkey.keyed.example': { txt: [['v=DKIM1; p=MIGf']] },
  'yahoo.example': { mx: [{ exchange: 'mx-biz.mail.am0.yahoodns.net', priority: 10 }], txt: [['v=spf1 ip4:9.9.9.8 -all']] },
  '_dmarc.yahoo.example': { txt: [['v=DMARC1; p=reject; rua=mailto:d@yahoo.example']] },
};

function fakeDns({ failing = [], extra = {} } = {}) {
  const get = (kind) => async (name) => {
    if (failing.some((f) => name.endsWith(f))) return { ok: false, error: 'ETIMEOUT' };
    const z = extra[name] || zones[name];
    if (!z || !z[kind]) return { ok: false, missing: true };
    return { ok: true, records: z[kind] };
  };
  return { txt: get('txt'), mx: get('mx'), cname: get('cname') };
}

const fakeDnsWith = (extra) => fakeDns({ extra });

module.exports = { fakeDns, fakeDnsWith, zones };
