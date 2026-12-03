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

class LookupFailed extends Error {}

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

// Adds Microsoft's include to an SPF record, keeping everything else.
function spfWithMicrosoft(record) {
  const terms = spfTerms(record);
  if (terms.some((t) => t.toLowerCase() === M365_SPF)) return record;
  const allAt = terms.findIndex((t) => /^[+\-~?]?all$/i.test(t) || /^redirect=/i.test(t));
  if (allAt < 0) terms.push(M365_SPF);
  else terms.splice(allAt, 0, M365_SPF);
  return `v=spf1 ${terms.join(' ')}`;
}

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

/**
 * @param {string} domain
 * @param {object} dns  see top of file
 * @param {{dkim?: {enabled, selector1, selector2}}} opts  DKIM settings from Exchange when known
 */
async function checkDomain(domain, dns, { dkim = null } = {}) {
  const result = {
    domain,
    status: 'OK', // OK | WARN | FIX | ERROR
    mx: { hosts: [], microsoft: false },
    spf: null,
    dmarc: null,
    dkim: null,
    issues: [], // { level: 'fix'|'warn', text }
    fixes: [], // { action: 'ADD'|'REPLACE'|'REVIEW', type, host, value, why }
    error: '',
  };
  const issue = (level, text) => result.issues.push({ level, text });
  const fix = (action, type, host, value, why) => result.fixes.push({ action, type, host, value, why });

  try {
    // MX
    const mx = (await must(dns.mx(domain))) || [];
    result.mx.hosts = mx.sort((a, b) => a.priority - b.priority).map((m) => String(m.exchange || '').toLowerCase());
    result.mx.microsoft = result.mx.hosts.some((h) => /\.mail\.protection\.outlook\.com$|\.mx\.microsoft$/.test(h));
    if (!mx.length) issue('warn', 'No MX record, so this domain can\'t receive mail. Fine if it\'s only used for sending or not used for mail.');

    // SPF
    const txt = joinTxt(await must(dns.txt(domain)));
    const spfRecords = txt.filter((r) => /^v=spf1(\s|$)/i.test(r));
    if (!spfRecords.length) {
      result.spf = { record: '', lookups: 0, breakdown: [] };
      issue('fix', 'No SPF record. Receiving servers can\'t tell which servers may send for this domain.');
      fix('ADD', 'TXT', '@', `v=spf1 ${M365_SPF} -all`, 'Lets Microsoft 365 send for the domain. If other services send as this domain too (a website, a mailing service), add their include before -all.');
    } else {
      const record = spfRecords.length > 1 ? mergeSpf(spfRecords) : spfRecords[0];
      const count = await countSpf(dns, domain, record);
      const allTerm = spfTerms(record).find((t) => /^[+\-~?]?all$/i.test(t)) || '';
      const hasRedirect = spfTerms(record).some((t) => /^redirect=/i.test(t));
      result.spf = { record: spfRecords.join('\n'), count: spfRecords.length, lookups: count.lookups, breakdown: count.breakdown, all: allTerm };
      const needsMs = result.mx.microsoft && !/include:spf\.protection\.outlook\.com/i.test(record) && !hasRedirect;
      let suggested = record;
      if (needsMs) suggested = spfWithMicrosoft(suggested);

      if (spfRecords.length > 1) {
        issue('fix', `${spfRecords.length} SPF records. There must be exactly one, otherwise SPF fails for every message.`);
      }
      if (needsMs) issue('fix', "SPF doesn't include Microsoft 365, but mail is delivered to Microsoft 365, so mail sent from it can fail SPF.");
      if (spfRecords.length > 1 || needsMs) {
        fix('REPLACE', 'TXT', '@', suggested, spfRecords.length > 1 ? 'Delete all the SPF records and add this one, which keeps everything from them.' : 'Replace the SPF record with this one; it adds Microsoft 365 and keeps the rest.');
      }
      if (count.lookups > SPF_LIMIT) {
        const top = count.breakdown.filter((b) => b.lookups > 1).slice(0, 4).map((b) => `${b.term} (${b.lookups})`).join(', ');
        issue('fix', `SPF needs ${count.lookups} DNS lookups; the limit is ${SPF_LIMIT}, so SPF fails. Biggest: ${top || 'see the breakdown'}.`);
        fix('REVIEW', 'TXT', '@', suggested, `Remove includes for services that no longer send as this domain, or ask a service for an IP-based record, to get under ${SPF_LIMIT} lookups.`);
      } else if (count.lookups >= 9) {
        issue('warn', `SPF needs ${count.lookups} of the ${SPF_LIMIT} DNS lookups allowed. Adding another service will break it.`);
      }
      for (const p of count.problems) issue('fix', p);
      if (/^\+?all$/i.test(allTerm)) issue('fix', 'SPF ends with +all, which lets any server in the world send as this domain.');
      else if (/^\?all$/i.test(allTerm)) issue('warn', 'SPF ends with ?all, which tells receivers not to judge. Use ~all or -all.');
      else if (!allTerm && !hasRedirect) issue('warn', 'SPF has no "all" at the end. Add ~all or -all.');
    }

    // DMARC
    const dmarcTxt = joinTxt(await must(dns.txt(`_dmarc.${domain}`))).filter((r) => /^v=DMARC1/i.test(r));
    if (!dmarcTxt.length) {
      result.dmarc = { record: '' };
      issue('fix', 'No DMARC record. Outlook.com, Hotmail, Gmail and Yahoo increasingly reject or junk mail from domains without one.');
      fix('ADD', 'TXT', '_dmarc', 'v=DMARC1; p=none; pct=100', 'Starts DMARC in monitor-only mode: receivers see the domain has DMARC, and nothing is blocked. Add rua=mailto:you@yourdomain to get reports, and move to p=quarantine once SPF and DKIM pass.');
    } else {
      const tags = parseDmarc(dmarcTxt[0]);
      result.dmarc = { record: dmarcTxt.join('\n'), policy: (tags.p || '').toLowerCase(), rua: tags.rua || '', pct: tags.pct || '' };
      if (dmarcTxt.length > 1) issue('fix', `${dmarcTxt.length} DMARC records. There must be exactly one, otherwise receivers ignore DMARC.`);
      if (!tags.p) issue('fix', 'The DMARC record has no policy (p=), so receivers ignore it.');
      else if (tags.p.toLowerCase() === 'none') issue('warn', 'DMARC is in monitor-only mode (p=none). Fine to start with; move to p=quarantine once SPF and DKIM pass.');
      if (!tags.rua) issue('warn', 'DMARC has no reporting address (rua=), so nobody sees who is sending as this domain.');
      if (tags.pct && Number(tags.pct) < 100) issue('warn', `DMARC only applies to ${tags.pct}% of mail (pct=${tags.pct}).`);
    }

    // DKIM (Microsoft 365 selectors)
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
    if (usesM365 || dkim) {
      for (const s of ['selector1', 'selector2']) {
        const want = expected && expected[s];
        if (want && sel[s] !== want) {
          issue('fix', sel[s] ? `DKIM ${s} points to the wrong place.` : `DKIM ${s} record is missing.`);
          fix(sel[s] ? 'REPLACE' : 'ADD', 'CNAME', `${s}._domainkey`, want, 'Lets Microsoft 365 sign mail for this domain.');
        } else if (!want && !sel[s]) {
          issue('fix', `DKIM ${s} record is missing.`);
          fix('ADD', 'CNAME', `${s}._domainkey`, `(copy from the Defender portal: Email authentication settings, DKIM, ${domain})`, 'Microsoft gives each domain its own value. Run a report for the tenant to see it here.');
        }
      }
      const cnamesOk = expected ? sel.selector1 === expected.selector1 && sel.selector2 === expected.selector2 : sel.selector1 && sel.selector2;
      if (dkim && !dkim.enabled && cnamesOk) issue('fix', 'The DKIM records are in place but DKIM signing is turned off in Microsoft 365. Turn it on in the Defender portal: Email authentication settings, DKIM.');
      else if (dkim && !dkim.enabled) issue('fix', 'DKIM signing is turned off in Microsoft 365. Add the records above, wait for DNS to update, then turn it on in the Defender portal.');
    }
  } catch (e) {
    if (!(e instanceof LookupFailed)) throw e;
    result.status = 'ERROR';
    result.error = `DNS lookups failed (${e.message}), so this result can't be trusted. Check the internet connection and try again.`;
    result.issues = [];
    result.fixes = [];
    return result;
  }

  result.status = result.issues.some((i) => i.level === 'fix') ? 'FIX' : result.issues.length ? 'WARN' : 'OK';
  return result;
}

// Plain text of the fixes, for pasting into a ticket or an email to whoever runs the DNS.
function fixesText(results) {
  const lines = [];
  for (const r of results) {
    if (!r.fixes || !r.fixes.length) continue;
    lines.push(`${r.domain}`);
    for (const f of r.fixes) {
      lines.push(`  ${f.action}  ${f.type}  ${f.host === '@' ? r.domain : `${f.host}.${r.domain}`}`);
      lines.push(`    ${f.value}`);
      if (f.why) lines.push(`    (${f.why})`);
    }
    lines.push('');
  }
  return lines.join('\n').trim();
}

module.exports = { checkDomain, parseDomains, cleanDomain, countSpf, mergeSpf, spfWithMicrosoft, parseDmarc, fixesText, SPF_LIMIT };
