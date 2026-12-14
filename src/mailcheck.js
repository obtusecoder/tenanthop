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

  try {
    // ---- MX
    const mx = (await must(dns.mx(domain))) || [];
    result.mx.hosts = mx.sort((a, b) => a.priority - b.priority).map((m) => String(m.exchange || '').toLowerCase());
    result.mx.microsoft = result.mx.hosts.some((h) => /\.mail\.protection\.outlook\.com$|\.mx\.microsoft$/.test(h));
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
      act(
        'fix',
        "There's no SPF record, so receiving mail servers can't tell which servers are allowed to send as this domain.",
        rec('ADD', 'TXT', '@', `v=spf1 ${M365_SPF} -all`),
        'Add this TXT record. If anything else sends mail as this domain (a website, a mailing list service, a scanner using another provider), add its include before -all.'
      );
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
    // Only Microsoft 365's DKIM records are known (selector1 and selector2). Mail that goes
    // through another provider uses that provider's own DKIM names, so it isn't checked.
    result.dkim.checked = !!(usesM365 || dkim);
    result.mailHost = mailHostOf(result.mx.hosts);
    if (usesM365 || dkim) {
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

module.exports = { checkDomain, parseDomains, cleanDomain, countSpf, mergeSpf, spfWithMicrosoft, spfWithAll, dmarcWith, parseDmarc, fixesText, mailHostOf, SPF_LIMIT };
