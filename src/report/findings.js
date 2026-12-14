'use strict';
// What the report flags: licences replaced rather than expired, and the list of things worth checking.

const { DAY, STALE_DAYS } = require('./util');
const { plural } = require('../words');

// A licence whose subscriptions all ended is only a problem if someone would be left without
// a licence: often the customer moved to another one (Basic to Standard, say) and the old one
// is just waiting to be deleted. Then it's "Replaced", not "Expired".
//   l.stranded: users (signed-in allowed) who have it and no other paid licence still in use
const { weigh } = require('./compromise');
const { caGaps } = require('./ca');
const { sharingIssues } = require('./tabs/sharing');

function markReplaced(d) {
  const ended = (l) => l.subStatus === 'Expired' || /suspended|lockedout|disabled/i.test(l.status || '');
  const inUse = new Set(d.licences.filter((l) => !l.free && !ended(l) && l.total > 0).map((l) => l.name));
  if (!Array.isArray(d.users) || !d.users.length) return;
  for (const l of d.licences) {
    if (!ended(l) && l.subStatus !== 'Warning') continue;
    const holders = d.users.filter((u) => u.enabled && (u.licences || []).includes(l.name));
    const stranded = holders.filter((u) => !(u.licences || []).some((x) => x !== l.name && inUse.has(x)));
    l.stranded = stranded.length;
    l.strandedNames = stranded.slice(0, 10).map((u) => u.name);
    if (!ended(l)) continue; // still working for now: keep the warning
    if (!stranded.length && inUse.size) {
      l.subStatus = 'Replaced';
      l.replacedBy = [...inUse];
      l.suspended = 0;
      l.warning = 0;
    }
  }
}

// Things worth a look, worst first. Only facts the report itself shows.
function findings(d, now = Date.now()) {
  const out = [];
  const add = (level, text, tab) => out.push({ level, text, tab });

  // Threats first: these are what to act on today.
  const w = weigh(d);
  const flagged = w.accounts.filter((a) => a.level === 'flag');
  const check = w.accounts.filter((a) => a.level === 'check');
  if (flagged.length) add('bad', `Possibly compromised: ${flagged.map((a) => a.name).join(', ')}, with two or more serious signs each.`, 'threats');
  if (check.length) add('warn', `One serious sign of a compromised account, worth checking: ${check.map((a) => a.name).join(', ')}.`, 'threats');
  const alerts = (d.threats && Array.isArray(d.threats.alerts) ? d.threats.alerts : []).filter((a) => a.severity === 'high' || a.severity === 'medium');
  if (alerts.length) add(alerts.some((a) => a.severity === 'high') ? 'bad' : 'warn', `${plural(alerts.length, 'open Defender alert')}: ${alerts.slice(0, 3).map((a) => a.title).join('; ')}${alerts.length > 3 ? '…' : ''}.`, 'threats');
  const gaps = caGaps(d);
  if (gaps && gaps.unprotected.length) add('bad', `Conditional Access doesn't require MFA for ${gaps.unprotected.map((u) => u.name).join(', ')}.`, 'access');
  for (const t of sharingIssues(d)) add('warn', t, 'sharing');
  const ga = d.roles.find((r) => r.name === 'Global Administrator');
  const gaUsers = ga ? ga.members.filter((m) => m.kind === 'user') : [];
  const userById = new Map(d.users.map((u) => [u.id, u]));

  const adminIds = new Set(d.roles.flatMap((r) => r.members.filter((m) => m.kind === 'user').map((m) => m.id)));
  const noMfa = [...adminIds].map((id) => userById.get(id)).filter((u) => u && u.enabled && u.mfa && !u.mfa.registered);
  if (noMfa.length) add('bad', `${noMfa.length} admin${noMfa.length === 1 ? ' has' : 's have'} no MFA method set up: ${noMfa.map((u) => u.name).join(', ')}.`, 'admins');

  const caOn = d.security.caPolicies ? d.security.caPolicies.filter((p) => p.state === 'On').length : 0;
  if (d.security.securityDefaults === false && !caOn) add('bad', 'Security defaults are off and no Conditional Access policy is on, so nothing in the tenant requires MFA.', 'overview');

  if (gaUsers.length > 4) add('warn', `${gaUsers.length} accounts are Global Administrators. Microsoft recommends fewer than 5.`, 'admins');
  if (gaUsers.length === 1) add('info', 'Only one account is a Global Administrator. A second (break-glass) account avoids being locked out.', 'admins');

  const blockedLicensed = d.users.filter((u) => !u.enabled && u.licences.length);
  if (blockedLicensed.length) add('warn', `${blockedLicensed.length} blocked account${blockedLicensed.length === 1 ? ' still has' : 's still have'} a licence.`, 'users');

  const spare = d.licences.filter((l) => !l.free && l.total - l.used > 0);
  if (spare.length) add('info', `Unassigned paid licences: ${spare.map((l) => `${l.total - l.used} × ${l.name}`).join(', ')}.`, 'licences');
  const over = d.licences.filter((l) => l.used > l.total && l.total > 0 && l.subStatus !== 'Replaced');
  if (over.length) add('warn', `More licences assigned than owned: ${over.map((l) => l.name).join(', ')}.`, 'licences');
  const expiring = d.licences.filter((l) => l.subStatus !== 'Replaced' && (l.warning > 0 || /warning|suspended/i.test(l.status) || l.subStatus === 'Expired' || l.subStatus === 'Warning'));
  if (expiring.length) {
    add(
      'warn',
      `Licences expired or about to stop working: ${expiring.map((l) => (l.stranded ? `${l.name} (${plural(l.stranded, 'user')} with no other licence: ${(l.strandedNames || []).join(', ')}${l.stranded > (l.strandedNames || []).length ? '…' : ''})` : l.name)).join(', ')}.`,
      'licences'
    );
  }
  // One licence over many subscriptions renewing on different days: easy to lose track of.
  const split = d.licences.filter((l) => !l.free && Array.isArray(l.subs) && new Set(l.subs.filter((x) => !x.ended && x.next).map((x) => new Date(x.next).toDateString())).size >= 3);
  if (split.length) {
    add(
      'info',
      `Licences bought as several subscriptions that renew on different dates (worth adding them to one at renewal): ${split
        .map((l) => {
          const live = l.subs.filter((x) => !x.ended);
          return `${l.name} (${live.length} subscriptions, ${new Set(live.filter((x) => x.next).map((x) => new Date(x.next).toDateString())).size} dates)`;
        })
        .join(', ')}.`,
      'licences'
    );
  }
  const replaced = d.licences.filter((l) => l.subStatus === 'Replaced' && l.used > 0);
  if (replaced.length) add('info', `Ended licences still on users who have another one (Microsoft removes them in time, or remove them yourself): ${replaced.map((l) => `${l.name} (${l.used})`).join(', ')}.`, 'licences');
  const soon = d.licences.filter((l) => !expiring.includes(l) && l.nextDate && l.nextDate - now <= 30 * DAY && l.nextDate >= now - DAY);
  const trials = soon.filter((l) => l.trial);
  if (trials.length) add('warn', `Trial ending within 30 days: ${trials.map((l) => `${l.name} (${new Date(l.nextDate).toISOString().slice(0, 10)})`).join(', ')}.`, 'licences');

  // App secrets and certificates that have run out or run out within 30 days.
  const ymd = (ms) => new Date(ms).toISOString().slice(0, 10);
  const KIND = { secret: 'secret', certificate: 'certificate', sso: 'single sign-on certificate' };
  const creds = (d.appCreds || []).filter((c) => c.end < now + 30 * DAY && c.end > now - 60 * DAY);
  const credGone = creds.filter((c) => c.end <= now);
  const credSoon = creds.filter((c) => c.end > now);
  if (credGone.length) add('bad', `App ${credGone.length === 1 ? 'sign-in has' : 'sign-ins have'} run out, so ${credGone.length === 1 ? 'that app has' : 'those apps have'} probably stopped working: ${credGone.map((c) => `${c.app} (${KIND[c.kind]}, ${ymd(c.end)})`).join(', ')}.`, 'admins');
  if (credSoon.length) add('warn', `App ${credSoon.length === 1 ? 'sign-in runs' : 'sign-ins run'} out within 30 days: ${credSoon.map((c) => `${c.app} (${KIND[c.kind]}, ${ymd(c.end)})`).join(', ')}.`, 'admins');

  // Domain names that have to be renewed with the registrar soon.
  const doms = (d.domainExpiry || []).filter((x) => x.expires && x.expires < now + 60 * DAY);
  if (doms.length) add(doms.some((x) => x.expires < now + 14 * DAY) ? 'bad' : 'warn', `Domain name${doms.length === 1 ? '' : 's'} to renew with the registrar: ${doms.map((x) => `${x.domain} (${x.expires < now ? 'ran out' : 'runs out'} ${ymd(x.expires)}${x.registrar ? `, ${x.registrar}` : ''})`).join(', ')}. When a domain lapses, its email and website stop.`, 'overview');
  const renewing = soon.filter((l) => !l.trial && !l.free);
  if (renewing.length) add('info', `Renewing or ending within 30 days: ${renewing.map((l) => l.name).join(', ')}.`, 'licences');

  const forwarding = d.mailboxes.filter((m) => m.forwardTo);
  if (forwarding.length) add('warn', `${forwarding.length} mailbox${forwarding.length === 1 ? ' forwards' : 'es forward'} mail: ${forwarding.map((m) => `${m.name} → ${m.forwardTo}`).join(', ')}.`, 'mailboxes');

  if (d.mailSettings && d.mailSettings.smtpAuthOff === false) add('info', 'SMTP AUTH is allowed for the whole organisation. Turn it off unless a printer or app needs it.', 'mail');
  if (d.mailSettings && d.mailSettings.auditOn === false) add('warn', 'Mailbox auditing is turned off.', 'mail');

  if (d.mailChecks && d.mailChecks.length) {
    // The DNS checks cover DKIM too (and more), so they replace the plain "DKIM is off" line.
    const fixes = d.mailChecks.filter((m) => m.status === 'FIX');
    for (const m of fixes) {
      const first = m.issues.filter((i) => i.level === 'fix').map((i) => i.text.replace(/\.$/, ''));
      add('bad', `${m.domain}: ${first.slice(0, 2).join('; ')}${first.length > 2 ? ` (+${first.length - 2} more)` : ''}. What to change is in Mail settings.`, 'mail');
    }
    const errs = d.mailChecks.filter((m) => m.status === 'ERROR');
    if (errs.length) add('info', `Mail checks couldn't look up DNS for ${errs.map((m) => m.domain).join(', ')}.`, 'mail');
  } else {
    const mailDomains = new Set(d.domains.filter((x) => x.verified && x.services.includes('Email') && !x.isInitial).map((x) => x.name.toLowerCase()));
    const dkimOff = d.dkim.filter((x) => !x.on && mailDomains.has(x.domain.toLowerCase()));
    if (dkimOff.length) add('warn', `DKIM signing is off for ${dkimOff.map((x) => x.domain).join(', ')}.`, 'mail');
  }

  if (d.users.some((u) => u.lastSignIn !== undefined)) {
    const stale = d.users.filter((u) => u.enabled && !u.guest && u.licences.length && u.lastSignIn !== undefined && (!u.lastSignIn || now - u.lastSignIn > STALE_DAYS * DAY));
    if (stale.length) add('info', `${stale.length} licensed account${stale.length === 1 ? " hasn't" : "s haven't"} signed in for ${STALE_DAYS} days.`, 'users');
  }

  const full = d.mailboxes.filter((m) => m.size && /GB/.test(m.quota) && m.size > 0.9 * parseFloat(m.quota) * 1024 ** 3);
  if (full.length) add('warn', `${full.length} mailbox${full.length === 1 ? ' is' : 'es are'} over 90% full: ${full.map((m) => m.name).join(', ')}.`, 'mailboxes');

  if (d.org && d.org.dirSync && d.org.lastDirSync && now - d.org.lastDirSync > DAY) add('warn', "Directory sync from the on-premises server hasn't run in over a day.", 'overview');

  const rank = { bad: 0, warn: 1, info: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}

module.exports = { findings, markReplaced };
