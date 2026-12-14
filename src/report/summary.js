'use strict';
// Tenant report: a report's summary, kept with it for the Overview, tenant page and client PDFs: health, checks, coming up and billing.

const { ACTIVE_BILLING } = require('./tabs/licences');
const { baseline, licenceUse, mailboxUse, renewals, weeklyScores } = require('./baseline');
const { weigh } = require('./compromise');
const { missingParts } = require('./html');
const { plural } = require('../words');

// A short summary kept alongside the report for the reports list.
const SUMMARY_DAY = 24 * 60 * 60 * 1000;

// For the health badges in the tenant list: Secure Score, the soonest licence renewal or
// trial end, and how many mail domains passed the DNS checks.
function healthSummary(d) {
  const now = d.generatedAt || Date.now();
  const s = d.secureScore;
  const score = s && s.max > 0 ? { current: Math.round(s.current * 10) / 10, max: s.max, pct: Math.round((s.current / s.max) * 100) } : null;
  const upcoming = (list) =>
    list
      .filter((l) => l.nextDate && l.nextDate >= now - SUMMARY_DAY && l.subStatus !== 'Replaced')
      .sort((a, b) => a.nextDate - b.nextDate)
      .map((l) => ({ at: l.nextDate, name: l.name, trial: !!l.trial }))[0] || null;
  // Replaced licences (ended, but everyone has another one) aren't a problem.
  const paid = (d.licences || []).filter((l) => (!l.free || l.trial) && l.subStatus !== 'Replaced');
  const expired = paid.filter((l) => l.subStatus === 'Expired' || /suspended/i.test(l.status || '')).map((l) => l.name);
  // Not renewed and in Microsoft's grace period: still working, but about to stop.
  const lapsing = paid.filter((l) => !expired.includes(l.name) && (l.subStatus === 'Warning' || /warning/i.test(l.status || ''))).map((l) => l.name);
  const checks = Array.isArray(d.mailChecks) ? d.mailChecks : [];
  const count = (st) => checks.filter((m) => m.status === st).length;
  return {
    score,
    renewal: upcoming(paid.filter((l) => !l.trial)),
    trial: upcoming(paid.filter((l) => l.trial)),
    expired,
    lapsing,
    mail: checks.length ? { domains: checks.length, fix: count('FIX'), warn: count('WARN'), ok: count('OK'), error: count('ERROR'), fixDomains: checks.filter((m) => m.status === 'FIX').map((m) => m.domain) } : null,
  };
}

function summary(d) {
  const missing = missingParts(d);
  return {
    ...healthSummary(d),
    // For the Overview pages: the baseline, licences and Secure Score over time.
    baseline: baseline(d),
    licenceUse: licenceUse(d),
    scoreHistory: d.secureScore ? weeklyScores(d.secureScore.history) : [],
    mailboxFull: mailboxUse(d),
    threats: threatSummary(d),
    // Licences bought as several subscriptions (for the tidy-up plan): those in use, soonest first.
    licenceSubs: (d.licences || [])
      .filter((l) => !l.free && Array.isArray(l.subs) && l.subs.filter((x) => !x.ended).length > 1)
      .map((l) => ({ name: l.name, subs: l.subs.filter((x) => !x.ended).map((x) => ({ seats: x.seats, next: x.next || null, created: x.created || null, trial: !!x.trial, autoRenew: x.autoRenew == null ? null : x.autoRenew })) })),
    // Who's billed and how they pay (cards by type and last 4 digits only).
    billing: billingSummary(d),
    comingUp: comingUp(d),
    renewals: renewals(d),
    users: d.users.filter((u) => !u.guest).length,
    mailboxes: d.notes.exchange || d.notes.mailboxes ? null : d.mailboxes.length,
    issues: d.checks.filter((c) => c.level !== 'info').length,
    partial: missing.length > 0,
    missing: missing.map((p) => ({ name: p.name, kind: p.kind })),
  };
}

// A card's expiry ("03/2028", "3/2028" or "2028-03") as the last moment of that month.
function cardEnd(expires) {
  const s = String(expires || '').trim();
  let m = /^(\d{1,2})\s*\/\s*(\d{2}|\d{4})$/.exec(s);
  let month;
  let year;
  if (m) {
    month = Number(m[1]);
    year = Number(m[2].length === 2 ? `20${m[2]}` : m[2]);
  } else if ((m = /^(\d{4})-(\d{1,2})/.exec(s))) {
    year = Number(m[1]);
    month = Number(m[2]);
  } else return null;
  if (!(month >= 1 && month <= 12)) return null;
  return Date.UTC(year, month, 1) - 1;
}

/**
 * Dated things coming up for a tenant, for the Overview and tenant page to remind about:
 * [{ kind: 'card'|'app'|'domain'|'seats', at, text, ... }]. The window decides how near is near.
 */
function comingUp(d) {
  const out = [];
  const b = d.billing && !d.billing.why ? d.billing : null;
  // Cards that run out before the next renewal they'd pay for.
  if (b) {
    for (const p of b.profiles || []) {
      const renewing = (b.subs || []).filter((x) => ACTIVE_BILLING(x) && x.autoRenew !== false && x.termEnd && (!x.profileId || !p.id || x.profileId === p.id)).sort((x, y) => x.termEnd - y.termEnd);
      for (const c of p.cards || []) {
        const end = cardEnd(c.expires);
        if (!end) continue;
        const next = renewing.find((x) => x.termEnd > end) ? renewing.find((x) => x.termEnd > end) : null;
        const card = `${c.brand || 'Card'}${c.last4 ? ` ending ${c.last4}` : ''}`;
        out.push({
          kind: 'card',
          at: end,
          card,
          before: next ? { name: next.name, at: next.termEnd } : null,
          text: next ? `${card} expires ${c.expires}, before ${next.name} renews` : `${card} expires ${c.expires}`,
        });
      }
    }
  }
  // App secrets and certificates.
  const KIND = { secret: 'secret', certificate: 'certificate', sso: 'single sign-on certificate' };
  for (const c of d.appCreds || []) out.push({ kind: 'app', at: c.end, text: `${c.app}: its ${KIND[c.kind] || c.kind} runs out` });
  // Domain names.
  for (const x of d.domainExpiry || []) if (x.expires) out.push({ kind: 'domain', at: x.expires, text: `${x.domain} has to be renewed${x.registrar ? ` with ${x.registrar}` : ''}` });
  // Seats nobody uses, before the subscription renews (most can only be lowered then).
  for (const l of d.licences || []) {
    if (l.free || !l.total) continue;
    const spare = Math.max(0, l.total - (l.used || 0));
    if (!spare) continue;
    const live = (l.subs || []).filter((x) => !x.ended && !x.trial && x.next && x.autoRenew !== false);
    const next = live.sort((x, y) => x.next - y.next)[0];
    if (!next) continue;
    // Already lowered for renewal? Microsoft's billing gives the number each subscription renews
    // with, where billing could be read. null: not known.
    const known = live.filter((x) => x.renewSeats != null);
    const lowered = known.length ? known.reduce((n, x) => n + Math.max(0, (x.seats || 0) - x.renewSeats), 0) : null;
    const item = { kind: 'seats', at: next.next, licence: l.name, spare, seats: next.seats, lowered, renewSeats: next.renewSeats != null ? next.renewSeats : null };
    if (lowered != null && lowered >= spare) item.text = `${l.name} is lowered for renewal: ${plural(lowered, 'seat')} fewer, so the ${spare} unused ${spare === 1 ? 'goes' : 'go'} when it renews`;
    else if (lowered) item.text = `${spare} unused ${l.name} seat${spare === 1 ? '' : 's'}: lowered by ${lowered} for renewal, ${spare - lowered} more to lower before it renews`;
    else item.text = `${spare} unused ${l.name} seat${spare === 1 ? '' : 's'}: lower the number before it renews`;
    out.push(item);
  }
  return out.sort((x, y) => x.at - y.at).slice(0, 60);
}

function billingSummary(d) {
  const b = d.billing;
  if (!b) return { read: false, why: d.notes.billing || '' };
  return {
    read: true,
    why: b.why || '',
    profiles: (b.profiles || []).map((p) => ({ name: p.name, billTo: p.billTo, email: p.email || '', cardsWhy: p.cardsWhy || '', cards: p.cards.map((c) => ({ brand: c.brand, kind: c.kind, last4: c.last4, expires: c.expires })) })),
    active: (b.subs || []).filter(ACTIVE_BILLING).length,
    autoRenewOff: (b.subs || []).filter((x) => x.autoRenew === false && !/^(deleted|cancelled|expired|disabled)$/i.test(x.status)).map((x) => ({ name: x.name, at: x.termEnd, seats: x.seats })),
  };
}

// Adds what changed since the last report to a summary (kept with the report).
function withChanges(sum, changes) {
  return changes ? { ...sum, changes: changes.count, changesSince: changes.since, changeGroups: changes.groups.map((g) => ({ title: g.title, n: g.items.length, items: g.items.slice(0, 5) })), urgent: (changes.urgent || []).slice(0, 20) } : sum;
}

// For the tenant page: accounts that may be compromised (or are worth checking), and open
// medium and high alerts. null for reports made before TenantHop looked.
function threatSummary(d) {
  if (!d.threats) return null;
  const w = weigh(d);
  if (!w.anyRead) return null;
  const alerts = Array.isArray(d.threats.alerts) ? d.threats.alerts.filter((a) => a.severity === 'high' || a.severity === 'medium') : [];
  return {
    accounts: w.accounts.slice(0, 10).map((a) => ({ name: a.name, upn: a.upn, level: a.level, signs: a.signs.filter((x) => x.serious).map((x) => x.text).slice(0, 4) })),
    alerts: alerts.slice(0, 10).map((a) => ({ title: a.title, severity: a.severity, created: a.created, users: a.users.slice(0, 3) })),
    alertCount: alerts.length,
  };
}

module.exports = { healthSummary, summary, withChanges };
