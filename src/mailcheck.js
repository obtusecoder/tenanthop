'use strict';
// Mail checks for a domain, from public DNS only (no sign-in): MX, SPF (with the
// 10-lookup limit), DMARC and Microsoft 365 DKIM. Each problem comes with the
// record to add or replace at the DNS host.
//
// `dns` is injected: { txt(name), mx(name), cname(name) }, each resolving to
//   { ok: true, records }            found
//   { ok: false, missing: true }     the name or record doesn't exist
//   { ok: false, error: 'text' }     the lookup itself failed (don't trust the result)

const SPF_LIMIT = 10;
const M365_SPF = 'include:spf.protection.outlook.com';
const SPF_LOOKUP_MECHS = new Set(['include', 'a', 'mx', 'ptr', 'exists']);

// Mail providers whose DKIM record names are known. `mx` picks the provider from a domain's
// MX hosts; `spf` spots it in an SPF record, and `include` is the SPF include it asks for.
// `keys` are the DKIM record names (selectors), and where the value is the same pattern for
// every domain, what it points to. `any`: the name is chosen in the provider's settings, so
// one record under any of these usual names is enough, and none found may just mean another
// name was chosen. Yahoo and mail.com aren't here: neither signs mail with DKIM for your own domain.
const PROVIDERS = [
  { id: 'google', name: 'Google Workspace', mx: /(^|\.)(google|googlemail)\.com$/, spf: /include:_spf\.google\.com/i, include: () => 'include:_spf.google.com', any: true, keys: [{ sel: 'google' }], where: 'the Google Admin console (admin.google.com): Apps, Google Workspace, Gmail, Authenticate email', type: 'TXT' },
  { id: 'zoho', name: 'Zoho Mail', mx: /(^|\.)zoho(mail)?\.[a-z.]+$/, spf: /include:(zoho|zohomail)\.[a-z.]+/i, include: (h) => `include:zoho.${(/\.zoho\.([a-z.]+)$/.exec(h) || [])[1] || 'com'}`, any: true, keys: [{ sel: 'zoho' }, { sel: 'zmail' }, { sel: 'default' }], where: 'the Zoho Mail admin console: Domains, the domain, Email configuration, DKIM', type: 'TXT' },
  { id: 'proton', name: 'Proton Mail', mx: /(^|\.)(protonmail\.ch|proton\.me|proton\.ch)$/, spf: /include:_spf\.protonmail\.ch/i, include: () => 'include:_spf.protonmail.ch', keys: [{ sel: 'protonmail' }, { sel: 'protonmail2' }, { sel: 'protonmail3' }], where: 'Proton Mail: Settings, All settings, Organization, Domain names, Review, then the DKIM tab', type: 'CNAME' },
  { id: 'mailboxorg', name: 'mailbox.org', mx: /(^|\.)mailbox\.org$/, spf: /include:mailbox\.org/i, include: () => 'include:mailbox.org', keys: [1, 2, 3, 4].map((n) => ({ sel: `MBO000${n}`, value: () => `MBO000${n}._domainkey.mailbox.org` })), where: "mailbox.org's settings for the domain", type: 'CNAME' },
  { id: 'tuta', name: 'Tuta', mx: /(^|\.)tutanota\.(de|com)$/, spf: /include:spf\.tutanota\.de/i, include: () => 'include:spf.tutanota.de', keys: [1, 2].map((n) => ({ sel: `s${n}`, value: () => `s${n}.domainkey.tutanota.de` })), where: 'Tuta: Settings, Global settings, Custom email domains', type: 'CNAME' },
  { id: 'icloud', name: 'iCloud Mail', mx: /(^|\.)mail\.icloud\.com$/, spf: /include:icloud\.com/i, include: () => 'include:icloud.com', keys: [{ sel: 'sig1', value: (d) => `sig1.dkim.${d}.at.icloudmailadmin.com` }], where: 'iCloud settings: Custom Email Domain', type: 'CNAME' },
  { id: 'fastmail', name: 'Fastmail', mx: /(^|\.)messagingengine\.com$/, spf: /include:spf\.messagingengine\.com/i, include: () => 'include:spf.messagingengine.com', keys: [1, 2, 3].map((n) => ({ sel: `fm${n}`, value: (d) => `fm${n}.${d}.dkim.fmhosted.com` })), where: 'Fastmail: Settings, Domains', type: 'CNAME' },
  { id: 'ionos', name: 'IONOS', mx: /(^|\.)(ionos\.[a-z.]+|kundenserver\.de|1and1\.[a-z.]+)$/, spf: /include:_spf(-[a-z]+)?\.ionos\.[a-z.]+/i, include: null, keys: [1, 2].map((n) => ({ sel: `s${n}-ionos`, value: () => `s${n}.dkim.ionos.com` })), where: "IONOS's DNS settings for the domain", type: 'CNAME' },
  { id: 'hostinger', name: 'Hostinger Email', mx: /(^|\.)hostinger\.com$/, spf: /include:_spf\.mail\.hostinger\.com/i, include: () => 'include:_spf.mail.hostinger.com', keys: ['a', 'b', 'c'].map((x) => ({ sel: `hostingermail-${x}`, value: () => `hostingermail-${x}.dkim.mail.hostinger.com` })), where: "Hostinger's email settings for the domain", type: 'CNAME' },
  { id: 'migadu', name: 'Migadu', mx: /(^|\.)migadu\.com$/, spf: /include:spf\.migadu\.com/i, include: () => 'include:spf.migadu.com', keys: [1, 2, 3].map((n) => ({ sel: `key${n}`, value: (d) => `key${n}.${d}._domainkey.migadu.com` })), where: "Migadu's DNS instructions for the domain", type: 'CNAME' },
  { id: 'privateemail', name: 'Namecheap Private Email', mx: /(^|\.)privateemail\.com$/, spf: /include:spf\.privateemail\.com/i, include: () => 'include:spf.privateemail.com', any: true, keys: [{ sel: 'privateemail' }, { sel: 'default' }], where: "Namecheap's Private Email settings for the domain", type: 'TXT' },
];
// Providers with no DKIM for your own domain, named so the result can say who they are.
const OTHER_NAMES = [
  [/(^|\.)yahoodns\.net$/, 'Yahoo'],
  [/(^|\.)mail\.com$/, 'mail.com'],
];
// Tried when the provider isn't known, in case DKIM is set up under a common name.
const COMMON_SELECTORS = ['default', 'dkim', 'mail', 'k1', 's1', 'key1', 'sig1', 'selector1'];

const providerByMx = (host) => PROVIDERS.find((p) => p.mx.test(host)) || null;

class LookupFailed extends Error {}
// A rebuilt report (from recorded DNS answers) asked something the recording doesn't have:
// a check added to TenantHop after the report was made.
class NotRecorded extends Error {}
const asked = async (p) => {
  try {
    return await p;
  } catch (e) {
    if (e && e.code === 'NOT_RECORDED') throw new NotRecorded(e.message);
    throw e;
  }
};

function cleanDomain(input) {
  let d = String(input || '').trim().toLowerCase();
  if (d.includes('@')) d = d.split('@').pop();
  d = d.replace(/^https?:\/\//, '').split(/[/?#\s]/)[0].replace(/\.$/, '');
  return /^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(d) ? d : null;
}

// "contoso.com, fabrikam.co.uk\n user@x.com" -> unique clean domains
function parseDomains(text) {
  const out = [];
  for (const part of String(text || '').split(/[\s,;]+/)) {
    const d = cleanDomain(part);
    if (d && !out.includes(d)) out.push(d);
  }
  return out;
}

// TXT records arrive as arrays of strings (long records are split into chunks).
const joinTxt = (records) => (records || []).map((r) => (Array.isArray(r) ? r.join('') : String(r)));

async function must(p) {
  const r = await p;
  if (!r.ok && !r.missing) throw new LookupFailed(r.error || 'lookup failed');
  return r.ok ? r.records : null;
}

// ---------------------------------------------------------------- SPF

function spfTerms(record) {
  return String(record).trim().split(/\s+/).slice(1).filter(Boolean);
}

function termInfo(term) {
  const m = /^([+\-~?]?)([a-z]+)(?:[:=](.*))?$/i.exec(term);
  if (!m) return null;
  return { qualifier: m[1] || '+', name: m[2].toLowerCase(), value: m[3] || '' };
}

/**
 * Counts the DNS lookups an SPF record needs, following include: and redirect=.
 * @returns {{lookups, breakdown: [{term, lookups}], problems: string[]}}
 */
async function countSpf(dns, domain, record, depth = 0, cache = new Map()) {
  let lookups = 0;
  const breakdown = [];
  const problems = [];
  for (const term of spfTerms(record)) {
    const t = termInfo(term);
    if (!t) continue;
    const isRedirect = t.name === 'redirect';
    if (!SPF_LOOKUP_MECHS.has(t.name) && !isRedirect) continue;
    let used = 1;
    if ((t.name === 'include' || isRedirect) && t.value && !/%\{/.test(t.value)) {
      const target = t.value.toLowerCase();
      if (depth >= 9) {
        problems.push(`SPF includes are nested too deeply at ${target}.`);
      } else {
        let sub = cache.get(target);
        if (!sub) {
          const recs = await must(dns.txt(target));
          const spf = joinTxt(recs).filter((r) => /^v=spf1(\s|$)/i.test(r));
          if (!spf.length) {
            sub = { lookups: 0, problems: [`${target} (in the SPF record) has no SPF record of its own, so SPF fails for anyone checking it.`] };
          } else {
            const r = await countSpf(dns, target, spf[0], depth + 1, cache);
            sub = { lookups: r.lookups, problems: r.problems };
          }
          cache.set(target, sub);
        }
        used += sub.lookups;
        problems.push(...sub.problems);
      }
    }
    lookups += used;
    if (depth === 0) breakdown.push({ term, lookups: used });
  }
  return { lookups, breakdown: breakdown.sort((a, b) => b.lookups - a.lookups), problems: [...new Set(problems)] };
}

// Adds an include to an SPF record before its ending, keeping everything else.
function spfWithInclude(record, include) {
  const terms = spfTerms(record);
  if (terms.some((t) => t.toLowerCase() === include.toLowerCase())) return record;
  const allAt = terms.findIndex((t) => /^[+\-~?]?all$/i.test(t) || /^redirect=/i.test(t));
  if (allAt < 0) terms.push(include);
  else terms.splice(allAt, 0, include);
  return `v=spf1 ${terms.join(' ')}`;
}
const spfWithMicrosoft = (record) => spfWithInclude(record, M365_SPF);

// Joins two or more SPF records into one (there must only ever be one).
function mergeSpf(records) {
  const seen = new Set();
  const terms = [];
  let all = null;
  for (const r of records) {
    for (const t of spfTerms(r)) {
      if (/^[+\-~?]?all$/i.test(t)) {
        // Keep the strictest: -all, then ~all, then ?all.
        const rank = { '-': 0, '~': 1, '?': 2, '+': 3, '': 3 };
        const q = /^([+\-~?]?)/.exec(t)[1];
        if (!all || rank[q] < rank[/^([+\-~?]?)/.exec(all)[1]]) all = t;
        continue;
      }
      if (!seen.has(t.toLowerCase())) {
        seen.add(t.toLowerCase());
        terms.push(t);
      }
    }
  }
  return `v=spf1 ${terms.join(' ')} ${all || '~all'}`.replace(/\s+/g, ' ').trim();
}

// ---------------------------------------------------------------- DMARC

function parseDmarc(record) {
  const tags = {};
  for (const part of String(record).split(';')) {
    const m = /^\s*([a-z]+)\s*=\s*(.*?)\s*$/i.exec(part);
    if (m) tags[m[1].toLowerCase()] = m[2];
  }
  return tags;
}

// ---------------------------------------------------------------- the check
//
// The result is a list of actions, each one thing to do (or a note):
//   { level: 'fix'         must be fixed: mail fails or is at risk now
//            'recommended' should be changed, nothing is failing yet
//            'note'        nothing to change, just good to know
//     problem: what's wrong, in one sentence
//     change:  the DNS record to add or change { action: 'ADD'|'REPLACE'|'REVIEW', type, host, value } or null
//     how:     what to do, in plain words
//     steps:   where to click in an admin centre, in order (optional)
//     portal:  the admin centre page the steps start on, for an "Open" button (optional) }

const DKIM_WHERE = 'Open the DKIM settings: in the Defender portal (security.microsoft.com), Email & collaboration, Policies & rules, Threat policies, Email authentication settings, then the DKIM tab.';

// SPF with its ending set to `q` (e.g. "~all"), replacing any ending it had.
function spfWithAll(record, q) {
  const terms = spfTerms(record).filter((t) => !/^[+\-~?]?all$/i.test(t));
  return `v=spf1 ${[...terms, q].join(' ')}`;
}

// DMARC record rebuilt with some tags changed, keeping the rest in order.
function dmarcWith(record, changes) {
  const parts = String(record)
    .split(';')
    .map((x) => x.trim())
    .filter(Boolean);
  const out = [];
  const done = new Set();
  for (const part of parts) {
    const k = (/^([a-z]+)\s*=/i.exec(part) || [])[1];
    const key = k ? k.toLowerCase() : '';
    if (key && key in changes) {
      done.add(key);
      if (changes[key] != null) out.push(`${key}=${changes[key]}`);
    } else out.push(part);
  }
  for (const [k, v] of Object.entries(changes)) if (!done.has(k) && v != null) out.push(`${k}=${v}`);
  return out.join('; ');
}

/**
 * @param {string} domain
 * @param {object} dns  see top of file
 * @param {{dkim?: {enabled, selector1, selector2}}} opts  DKIM settings from Exchange when known
 */
async function checkDomain(domain, dns, { dkim = null } = {}) {
  const result = {
    domain,
    status: 'OK', // OK | WARN (changes recommended) | FIX (must fix) | ERROR
    mx: { hosts: [], microsoft: false },
    spf: null,
    dmarc: null,
    dkim: null,
    actions: [],
    issues: [], // older shape, kept for the report's "Things to check": { level: 'fix'|'warn', text }
    fixes: [], // older shape: { action, type, host, value, why }
    error: '',
  };
  const act = (level, problem, change, how, extra = {}) => result.actions.push({ level, problem, change: change || null, how: how || '', steps: extra.steps || [], portal: extra.portal || '' });
  const rec = (action, type, host, value) => ({ action, type, host, value });
  const clean = (v) => String(v || '').toLowerCase().replace(/\.$/, '');

  // A DKIM key at <name>._domainkey: a CNAME (shown as where it points), or a TXT with a key in it.
  async function lookupKey(name) {
    const c = await asked(dns.cname(`${name}._domainkey.${domain}`));
    if (!c.ok && !c.missing) throw new LookupFailed(c.error || 'lookup failed');
    if (c.ok && c.records.length) return { type: 'CNAME', value: clean(c.records[0]) };
    const t = await asked(dns.txt(`${name}._domainkey.${domain}`));
    if (!t.ok && !t.missing) throw new LookupFailed(t.error || 'lookup failed');
    const key = joinTxt(t.ok ? t.records : []).find((r) => /(^|;)\s*p=|v=DKIM1/i.test(r));
    return key ? { type: 'TXT', value: key } : null;
  }

  // One provider's DKIM records: the rows to show, and actions for anything missing or wrong.
  // A provider found only in SPF may no longer send, so its problems are recommended, not must-fix.
  async function providerDkim(p, fromMx) {
    const found = await Promise.all(p.keys.map(async (k) => ({ k, got: await lookupKey(k.sel) })));
    const name = (k) => `${k.sel}._domainkey`;
    const level = fromMx && !p.any ? 'fix' : 'recommended';
    const via = fromMx ? `this domain's mail goes through ${p.name}` : `SPF allows ${p.name} to send as this domain`;
    const where = p.where;
    if (p.any) {
      const hit = found.find((f) => f.got);
      if (hit) return [{ name: name(hit.k), provider: p.name, value: hit.got.value, state: 'ok' }];
      const names = p.keys.map(name);
      const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`;
      act(
        level,
        `No ${p.name} DKIM record was found, but ${via}. Without one, ${p.name} can't sign its mail as this domain.`,
        null,
        `${p.name} gives each domain its own DKIM record. Turn DKIM on in ${where}, and add the TXT record it shows at the DNS host. TenantHop looked for ${list}: if a different name was chosen in ${p.name}, it can't be seen from here.`
      );
      return [{ name: list, provider: p.name, value: '', state: 'missing' }];
    }
    const rows = found.map(({ k, got }) => {
      const want = k.value ? clean(k.value(domain)) : '';
      return { name: name(k), provider: p.name, value: got ? got.value : '', state: !got ? 'missing' : want && got.type === 'CNAME' && got.value !== want ? 'wrong' : 'ok', want, k };
    });
    const missing = rows.filter((r) => r.state === 'missing');
    for (const r of rows.filter((x) => x.state === 'wrong')) {
      act(level, `The ${p.name} DKIM record ${r.name} points to the wrong place, so ${p.name} can't sign mail with it.`, rec('REPLACE', 'CNAME', r.name, r.want), 'Change this CNAME record at the DNS host to point here. On Cloudflare, set it to DNS only (grey cloud).');
    }
    if (missing.length) {
      const all = missing.length === rows.length;
      const lvl = all ? level : 'recommended';
      const problem = (what) =>
        all
          ? `${what}, but ${via}. Without ${rows.length === 1 ? 'it' : 'them'}, ${p.name} can't sign its mail as this domain.`
          : `${what}. ${p.name} signs with the ${rows.length - missing.length === 1 ? 'other one' : 'others'} for now, but it switches between them, so signing can stop working.`;
      if (missing.every((r) => r.want)) {
        for (const r of missing) act(lvl, problem(`The ${p.name} DKIM record ${r.name} is missing`), rec('ADD', 'CNAME', r.name, r.want), 'Add this CNAME record at the DNS host. On Cloudflare, set it to DNS only (grey cloud).');
        if (all) act('note', `After adding the ${p.name} DKIM ${missing.length === 1 ? 'record' : 'records'}, check DKIM is turned on in ${where}.`, null, '');
      } else {
        const names = missing.map((r) => r.name);
        const what = names.length === 1 ? `The ${p.name} DKIM record ${names[0]} is missing` : `The ${p.name} DKIM records ${names.slice(0, -1).join(', ')} and ${names[names.length - 1]} are missing`;
        act(lvl, problem(what), null, `${p.name} gives each domain its own DKIM values. Copy them into new ${p.type} records with the same names at the DNS host. They're in ${where}.`);
      }
    }
    return rows.map(({ name: n, provider, value, state, want }) => ({ name: n, provider, value, state, want }));
  }

  try {
    // ---- MX
    const mx = (await must(dns.mx(domain))) || [];
    result.mx.hosts = mx.sort((a, b) => a.priority - b.priority).map((m) => String(m.exchange || '').toLowerCase());
    result.mx.microsoft = result.mx.hosts.some((h) => /\.mail\.protection\.outlook\.com$|\.mx\.microsoft$/.test(h));
    const mxProvider = result.mx.microsoft ? null : result.mx.hosts.map(providerByMx).find(Boolean) || null;
    result.mx.provider = result.mx.microsoft ? 'Microsoft 365' : mxProvider ? mxProvider.name : '';
    const mxHost = mxProvider ? result.mx.hosts.find((h) => mxProvider.mx.test(h)) : '';
    if (!mx.length) {
      act('note', "This domain has no MX record, so it can't receive mail.", null, 'Nothing to change if the domain is only used for sending, or not used for mail at all. If it should receive mail through Microsoft 365:', {
        portal: 'domains',
        steps: ['Open the Microsoft 365 admin centre, Settings, Domains.', `Select ${domain}, then DNS records.`, 'Add the MX record it shows at the DNS host.'],
      });
    }

    // ---- SPF
    const txt = joinTxt(await must(dns.txt(domain)));
    const spfRecords = txt.filter((r) => /^v=spf1(\s|$)/i.test(r));
    if (!spfRecords.length) {
      result.spf = { record: '', lookups: 0, breakdown: [] };
      const noSpf = "There's no SPF record, so receiving mail servers can't tell which servers are allowed to send as this domain.";
      const others = 'If anything else sends mail as this domain (a website, a mailing list service, a scanner using another provider), add its include before -all.';
      const host = mailHostOf(result.mx.hosts);
      if (mxProvider && mxProvider.include) act('fix', noSpf, rec('ADD', 'TXT', '@', `v=spf1 ${mxProvider.include(mxHost)} -all`), `Add this TXT record, which allows ${mxProvider.name} to send. ${others}`);
      else if (mxProvider || (host && !result.mx.microsoft)) act('fix', noSpf, null, `Add an SPF record (a TXT record starting v=spf1) listing the servers that send as this domain. ${mxProvider ? mxProvider.name : host} gives the include to use for its servers.`);
      else act('fix', noSpf, rec('ADD', 'TXT', '@', `v=spf1 ${M365_SPF} -all`), `Add this TXT record. ${others}`);
    } else {
      const merged = spfRecords.length > 1 ? mergeSpf(spfRecords) : spfRecords[0];
      const count = await countSpf(dns, domain, merged);
      const allTerm = spfTerms(merged).find((t) => /^[+\-~?]?all$/i.test(t)) || '';
      const hasRedirect = spfTerms(merged).some((t) => /^redirect=/i.test(t));
      result.spf = { record: spfRecords.join('\n'), count: spfRecords.length, lookups: count.lookups, breakdown: count.breakdown, all: allTerm };

      // Everything that can be corrected automatically goes into ONE replacement record.
      let suggested = merged;
      const mustFix = [];
      const shouldFix = [];
      if (spfRecords.length > 1) mustFix.push(`There are ${spfRecords.length} SPF records. There must be exactly one, otherwise SPF fails for every message.`);
      if (result.mx.microsoft && !/include:spf\.protection\.outlook\.com/i.test(merged) && !hasRedirect) {
        mustFix.push("SPF doesn't include Microsoft 365, but this domain's mail goes through Microsoft 365, so mail sent from it can fail SPF.");
        suggested = spfWithMicrosoft(suggested);
      } else if (mxProvider && mxProvider.include && !mxProvider.spf.test(merged) && !hasRedirect) {
        mustFix.push(`SPF doesn't include ${mxProvider.name}, but this domain's mail goes through ${mxProvider.name}, so mail sent from it can fail SPF.`);
        suggested = spfWithInclude(suggested, mxProvider.include(mxHost));
      }
      if (/^\+?all$/i.test(allTerm)) {
        mustFix.push('SPF ends with +all, which allows any server in the world to send as this domain.');
        suggested = spfWithAll(suggested, '~all');
      } else if (/^\?all$/i.test(allTerm)) {
        shouldFix.push('SPF ends with ?all, which tells receiving servers not to judge mail from other servers.');
        suggested = spfWithAll(suggested, '~all');
      } else if (!allTerm && !hasRedirect) {
        shouldFix.push('SPF has no "all" at the end, so receiving servers don\'t know what to do with mail from other servers.');
        suggested = spfWithAll(suggested, '~all');
      }
      if (mustFix.length || shouldFix.length) {
        act(
          mustFix.length ? 'fix' : 'recommended',
          [...mustFix, ...shouldFix].join(' '),
          rec('REPLACE', 'TXT', '@', suggested),
          spfRecords.length > 1
            ? 'Delete every SPF record (TXT records starting v=spf1) and add this one instead. It keeps everything that was in them.'
            : 'Replace the current SPF record (the TXT record starting v=spf1) with this one. Everything else in it stays the same.'
        );
      }
      if (count.lookups > SPF_LIMIT) {
        const top = count.breakdown.filter((b) => b.lookups > 1).slice(0, 4).map((b) => `${b.term} (${b.lookups})`).join(', ');
        act(
          'fix',
          `SPF needs ${count.lookups} DNS lookups, but the limit is ${SPF_LIMIT}, so SPF fails and mail can be rejected.${top ? ` The biggest are ${top}.` : ''}`,
          rec('REVIEW', 'TXT', '@', suggested),
          `This needs a person to decide. Remove includes for services that no longer send as this domain, or ask a service for a record with fewer lookups, until it uses ${SPF_LIMIT} or fewer. This is the record to start from.`
        );
      } else if (count.lookups >= 9) {
        act('note', `SPF uses ${count.lookups} of the ${SPF_LIMIT} DNS lookups allowed.`, null, 'Nothing to change now. Adding another service to SPF will break it, so remove an unused include first if you need to add one.');
      }
      for (const p of count.problems) act('fix', p, null, 'Remove that include from the SPF record, or ask that service for its correct include.');
    }

    // ---- DMARC
    const dmarcTxt = joinTxt(await must(dns.txt(`_dmarc.${domain}`))).filter((r) => /^v=DMARC1/i.test(r));
    const reportsTo = `mailto:dmarc-reports@${domain}`;
    if (!dmarcTxt.length) {
      result.dmarc = { record: '' };
      act(
        'fix',
        "There's no DMARC record. Outlook.com, Hotmail, Gmail and Yahoo increasingly reject or junk mail from domains without one.",
        rec('ADD', 'TXT', '_dmarc', `v=DMARC1; p=none; rua=${reportsTo}`),
        `Add this TXT record. p=none only monitors, so nothing is blocked. Reports go to dmarc-reports@${domain}: create that address as a shared mailbox or alias, or change it to one you already read.`
      );
    } else {
      const record = dmarcTxt[0];
      const tags = parseDmarc(record);
      const policy = (tags.p || '').toLowerCase();
      result.dmarc = { record: dmarcTxt.join('\n'), policy, rua: tags.rua || '', pct: tags.pct || '' };
      if (dmarcTxt.length > 1) {
        act('fix', `There are ${dmarcTxt.length} DMARC records. There must be exactly one, otherwise receiving servers ignore DMARC.`, rec('REPLACE', 'TXT', '_dmarc', record), 'Delete every TXT record at _dmarc and keep just this one.');
      }
      if (!policy) {
        act('fix', "The DMARC record has no policy (p=), so receiving servers ignore it.", rec('REPLACE', 'TXT', '_dmarc', dmarcWith(record, { p: 'none' })), 'Replace the DMARC record with this one, which adds the policy.');
      }
      // Step 1: reports, so you can see what would be affected before tightening.
      const step1 = {};
      if (!tags.rua) step1.rua = reportsTo;
      if (tags.pct && Number(tags.pct) < 100) step1.pct = null;
      if (Object.keys(step1).length) {
        const why = [];
        if (!tags.rua) why.push('DMARC has no reporting address (rua=), so nobody can see what is sending as this domain or whether it passes');
        if (tags.pct && Number(tags.pct) < 100) why.push(`DMARC only applies to ${tags.pct}% of mail (pct=${tags.pct})`);
        act(
          'recommended',
          `${why.join('. ')}.`,
          rec('REPLACE', 'TXT', '_dmarc', dmarcWith(record, step1)),
          `Replace the DMARC record with this one.${!tags.rua ? ` Reports go to dmarc-reports@${domain}: create that address as a shared mailbox or alias, or change it to one you already read.` : ''}`
        );
      }
      // Step 2: from monitoring to protecting, once the reports look right.
      if (policy === 'none') {
        act(
          'recommended',
          'DMARC is in monitor-only mode (p=none), so mail pretending to be from this domain is still delivered.',
          rec('REPLACE', 'TXT', '_dmarc', dmarcWith(record, { ...step1, p: 'quarantine' })),
          step1.rua
            ? 'Do this after the change above has collected a couple of weeks of reports showing your real mail passing SPF or DKIM. Otherwise genuine mail may go to junk.'
            : 'Check the DMARC reports first: once they show your real mail passing SPF or DKIM, replace the record with this one. Otherwise genuine mail may go to junk.'
        );
      }
    }

    // ---- DKIM (Microsoft 365 selectors)
    const sel = {};
    for (const s of ['selector1', 'selector2']) {
      const r = await dns.cname(`${s}._domainkey.${domain}`);
      if (!r.ok && !r.missing) throw new LookupFailed(r.error || 'lookup failed');
      sel[s] = r.ok && r.records.length ? String(r.records[0]).toLowerCase().replace(/\.$/, '') : '';
    }
    // Exact values are only known when Exchange gave both (from a report).
    const expected = dkim && dkim.selector1 && dkim.selector2 ? { selector1: String(dkim.selector1).toLowerCase().replace(/\.$/, ''), selector2: String(dkim.selector2).toLowerCase().replace(/\.$/, '') } : null;
    result.dkim = { selector1: sel.selector1, selector2: sel.selector2, enabled: dkim ? !!dkim.enabled : null, expected };
    const usesM365 = result.mx.microsoft || (result.spf && /spf\.protection\.outlook\.com/i.test(result.spf.record));
    result.mailHost = mailHostOf(result.mx.hosts);
    const rows = [];
    if (usesM365 || dkim) {
      for (const s of ['selector1', 'selector2']) {
        const want = expected && expected[s];
        rows.push({ name: `${s}._domainkey`, provider: 'Microsoft 365', value: sel[s], state: !sel[s] ? 'missing' : want && sel[s] !== want ? 'wrong' : 'ok' });
      }
      const unknownMissing = [];
      for (const s of ['selector1', 'selector2']) {
        const want = expected && expected[s];
        if (want && sel[s] !== want) {
          act(
            'fix',
            sel[s] ? `The DKIM ${s} record points to the wrong place, so Microsoft 365 can't sign mail for this domain.` : `The DKIM ${s} record is missing, so Microsoft 365 can't sign mail for this domain.`,
            rec(sel[s] ? 'REPLACE' : 'ADD', 'CNAME', `${s}._domainkey`, want),
            `${sel[s] ? 'Change this CNAME record at the DNS host to point here.' : 'Add this CNAME record at the DNS host.'} On Cloudflare, set it to DNS only (grey cloud).`
          );
        } else if (!want && !sel[s]) unknownMissing.push(s);
      }
      if (unknownMissing.length) {
        const both = unknownMissing.length === 2;
        act(
          'fix',
          both ? "The two DKIM records are missing, so Microsoft 365 can't sign mail for this domain." : `The DKIM ${unknownMissing[0]} record is missing, so Microsoft 365 can't sign mail for this domain.`,
          null,
          'Microsoft gives each domain its own DKIM values. Get them from the Defender portal (or run a report for the tenant and check again, which shows them here):',
          {
            portal: 'dkim',
            steps: [
              DKIM_WHERE,
              `In the row for ${domain}, slide the toggle to Enabled. A message opens with the two CNAME values; select OK. (If the domain says No DKIM keys saved, click its row and select Create DKIM keys instead.)`,
              `Click the ${domain} row (not the toggle) to open its details. Under Publish CNAMEs, copy each value into a new CNAME record at the DNS host, named selector1._domainkey and selector2._domainkey.`,
              'Wait for DNS to update (a few minutes, up to an hour), then come back to the same details and turn on "Sign messages for this domain with DKIM signatures". It shows "Signing DKIM signatures for this domain" once it works.',
            ],
          }
        );
      }
      const cnamesOk = expected ? sel.selector1 === expected.selector1 && sel.selector2 === expected.selector2 : sel.selector1 && sel.selector2;
      const turnOn = [
        DKIM_WHERE,
        `Click the ${domain} row (not the toggle) to open its details.`,
        'Turn on "Sign messages for this domain with DKIM signatures" and select OK. It shows "Signing DKIM signatures for this domain" once it works.',
        "If it says the CNAME records are missing, DNS hasn't updated yet: wait and try again (up to an hour).",
      ];
      if (dkim && !dkim.enabled) {
        act(
          'fix',
          "DKIM signing is turned off in Microsoft 365, so mail from this domain isn't signed.",
          null,
          cnamesOk ? 'The DNS records are already in place, so it only needs turning on:' : 'First add the DKIM records above. Then turn it on:',
          { portal: 'dkim', steps: turnOn }
        );
      } else if (!dkim && cnamesOk) {
        act('note', "Both DKIM records are in place. Whether signing is turned on can only be seen with a report for the tenant, or in the Defender portal:", null, '', { portal: 'dkim', steps: turnOn.slice(0, 3) });
      }
    }

    // ---- DKIM (other providers): the one the MX points to, and any others SPF lets send.
    const spfRecord = (result.spf && result.spf.record) || '';
    const others = [];
    if (mxProvider) others.push({ p: mxProvider, fromMx: true });
    for (const p of PROVIDERS) if (p !== mxProvider && p.spf.test(spfRecord)) others.push({ p, fromMx: false });
    const notRecorded = [];
    for (const o of others) {
      const mark = result.actions.length;
      try {
        rows.push(...(await providerDkim(o.p, o.fromMx)));
      } catch (e) {
        if (!(e instanceof NotRecorded)) throw e;
        result.actions.length = mark;
        notRecorded.push(o.p.name);
      }
    }
    if (!usesM365 && !dkim && !others.length && result.mx.hosts.length) {
      // Not a provider TenantHop knows: look under a few common names, in case it's there anyway.
      try {
        const found = await Promise.all(COMMON_SELECTORS.map((name) => lookupKey(name)));
        found.forEach((k, i) => k && rows.push({ name: `${COMMON_SELECTORS[i]}._domainkey`, provider: '', value: k.value, state: 'ok' }));
      } catch (e) {
        if (!(e instanceof NotRecorded)) throw e;
        notRecorded.push('');
      }
    }
    const later = notRecorded.filter(Boolean);
    const laterText = `this report was made before TenantHop checked DKIM records${later.length ? ` for ${later.join(' and ')}` : ' here'}. Run the report again to check them.`;
    if (later.length && rows.length) act('note', laterText.replace(/^t/, 'T'), null, '');
    result.dkim.rows = rows;
    result.dkim.checked = rows.length > 0;
    result.dkim.providers = [...(usesM365 || dkim ? ['Microsoft 365'] : []), ...others.map((o) => o.p.name)];
    if (!rows.length && notRecorded.length) {
      result.dkim.note = laterText;
    } else if (!rows.length) {
      const named = (OTHER_NAMES.find(([re]) => result.mx.hosts.some((h) => re.test(h))) || [])[1] || result.mailHost;
      result.dkim.note = named
        ? `this domain's mail goes through ${named}, and TenantHop doesn't know its DKIM record names. Check ${named}'s settings to see whether DKIM is on.`
        : "this domain has no MX record, and its SPF doesn't name a mail provider TenantHop knows.";
    }
  } catch (e) {
    if (!(e instanceof LookupFailed)) throw e;
    result.status = 'ERROR';
    result.error = `DNS lookups failed (${e.message}), so this result can't be trusted. Check the internet connection and try again.`;
    result.actions = [];
    return result;
  }

  const order = { fix: 0, recommended: 1, note: 2 };
  result.actions.sort((a, b) => order[a.level] - order[b.level]);
  result.issues = result.actions.filter((a) => a.level !== 'note').map((a) => ({ level: a.level === 'fix' ? 'fix' : 'warn', text: a.problem }));
  result.fixes = result.actions.filter((a) => a.change).map((a) => ({ ...a.change, why: a.how }));
  result.status = result.actions.some((a) => a.level === 'fix') ? 'FIX' : result.actions.some((a) => a.level === 'recommended') ? 'WARN' : 'OK';
  return result;
}

// The mail provider's own domain, from the first MX host: "mxext1.mailbox.org" -> "mailbox.org",
// "mx1.example.co.uk" -> "example.co.uk". Empty when there's no MX.
const TWO_PART = /^(co|com|org|net|ac|gov|ltd|plc|me)\.[a-z]{2}$/;
function mailHostOf(hosts) {
  const h = String((hosts || [])[0] || '').toLowerCase().replace(/\.$/, '');
  const parts = h.split('.').filter(Boolean);
  if (parts.length < 2) return '';
  return parts.slice(TWO_PART.test(parts.slice(-2).join('.')) ? -3 : -2).join('.');
}


// What to show for DKIM, for results of any age: { rows: [{name, provider, value, state}], note }.
// `note` (when set) says why DKIM wasn't checked. Results from before 2.7.1 have no rows.
function dkimView(m) {
  const dk = (m && m.dkim) || {};
  if (Array.isArray(dk.rows)) return { rows: dk.rows, note: dk.rows.length ? '' : dk.note || "this domain's mail provider isn't one TenantHop knows." };
  if (dk.checked === false) {
    const host = m.mailHost;
    return { rows: [], note: host ? `this domain's mail goes through ${host}, so its DKIM records are ${host}'s, not Microsoft 365's.` : "this domain's mail doesn't go through Microsoft 365, so its DKIM records aren't Microsoft 365's." };
  }
  const rows = ['selector1', 'selector2'].map((s) => {
    const want = dk.expected && dk.expected[s];
    return { name: `${s}._domainkey`, provider: 'Microsoft 365', value: dk[s] || '', state: !dk[s] ? 'missing' : want && dk[s] !== want ? 'wrong' : 'ok' };
  });
  return { rows, note: '' };
}

const LEVEL_WORDS = { fix: 'MUST FIX', recommended: 'RECOMMENDED', note: 'NOTE' };

// Plain text of what to change, for pasting into a ticket or an email to whoever runs the DNS.
function fixesText(results) {
  const lines = [];
  for (const r of results) {
    const list = (r.actions || []).filter((a) => a.level !== 'note');
    if (!list.length) continue;
    lines.push(r.domain);
    list.forEach((a, i) => {
      lines.push(`  ${i + 1}. ${LEVEL_WORDS[a.level]}: ${a.problem}`);
      if (a.change) {
        lines.push(`     ${a.change.action} ${a.change.type} record  ${a.change.host === '@' ? r.domain : `${a.change.host}.${r.domain}`}`);
        lines.push(`     ${a.change.value}`);
      }
      if (a.how) lines.push(`     ${a.how}`);
      (a.steps || []).forEach((t, k) => lines.push(`       ${String.fromCharCode(97 + k)}) ${t}`));
    });
    lines.push('');
  }
  return lines.join('\n').trim();
}

module.exports = { checkDomain, parseDomains, cleanDomain, countSpf, mergeSpf, spfWithMicrosoft, spfWithInclude, dkimView, PROVIDERS, spfWithAll, dmarcWith, parseDmarc, fixesText, mailHostOf, SPF_LIMIT };
