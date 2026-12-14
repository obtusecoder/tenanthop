'use strict';
// The security baseline: the same checks for every tenant, from its report, so tenants can
// be compared side by side. Each check is ok, warn, bad, or unknown (the report couldn't
// tell: no permission, no licence for it, or the part failed).
//
// fix: a PowerShell job (and its values) that sorts it, where TenantHop has one.

// group: how the Overview groups the columns.
const CHECKS = [
  { id: 'compromised', label: 'No signs of a compromised account', group: 'Threats' },
  { id: 'alerts', label: 'No open high or medium alerts', group: 'Threats' },
  { id: 'mfa', label: 'MFA required', group: 'Sign-in' },
  { id: 'adminMfa', label: 'Admins have MFA', group: 'Sign-in' },
  { id: 'legacy', label: 'Old sign-in methods blocked', group: 'Sign-in' },
  { id: 'admins', label: 'Global admins (2 to 4)', group: 'Accounts' },
  { id: 'adminsSeparate', label: 'Admin accounts not used for email', group: 'Accounts' },
  { id: 'staleUsers', label: 'No unused accounts', group: 'Accounts' },
  { id: 'staleGuests', label: 'No unused guests', group: 'Accounts' },
  { id: 'appConsent', label: "Users can't approve risky apps", group: 'Accounts' },
  { id: 'guestInvites', label: "Guests can't invite guests", group: 'Accounts' },
  { id: 'smtpAuth', label: 'SMTP AUTH off', group: 'Mail' },
  { id: 'mail', label: 'SPF, DKIM and DMARC', group: 'Mail' },
  { id: 'dmarc', label: 'DMARC enforced', group: 'Mail' },
  { id: 'forwarding', label: 'No forwarding outside', group: 'Mail' },
  { id: 'audit', label: 'Mailbox auditing on', group: 'Logging' },
  { id: 'unifiedAudit', label: 'Audit log on', group: 'Logging' },
  { id: 'licences', label: 'No licences on blocked users', group: 'Licences' },
  { id: 'score', label: 'Secure Score 60% or more', group: 'Licences' },
];
const STALE_DAYS = 90;

const { isNonprofit } = require('./skus');
const { plural } = require('../words');
const { caGaps } = require('./ca');
const { weigh } = require('./compromise');

const DAY = 864e5;
const domainOf = (a) => String(a || '').split('@')[1]?.toLowerCase() || '';

function baseline(d) {
  const now = d.generatedAt || Date.now();
  const out = {};
  const set = (id, status, detail, fix) => (out[id] = { status, detail, ...(fix ? { fix } : {}) });
  const sec = d.security || {};
  // A part the tenant's licences don't include (Entra ID P1 for sign-in times, say): the checks
  // that need it don't apply, so they're left out, and come back once a report can read it.
  const needsLicence = (part) => !!(d.noteKinds && d.noteKinds[part] === 'licence');
  const ca = Array.isArray(sec.caPolicies) ? sec.caPolicies.filter((p) => p.state === 'On') : null;

  // MFA for everyone: security defaults, or Conditional Access (only the policy names are
  // known, so any policy that's on counts; check them in Entra).
  if (sec.securityDefaults === true) set('mfa', 'ok', 'Security defaults are on.');
  else if (ca && ca.length) {
    // With each policy's detail (reports from 2.8.0), check MFA really reaches every admin.
    const gaps = caGaps(d);
    if (gaps && gaps.unprotected.length) set('mfa', 'bad', `Conditional Access doesn't require MFA for ${plural(gaps.unprotected.length, 'admin')}: ${gaps.unprotected.map((u) => `${u.name} (${u.why})`).join('; ')}.`);
    else if (gaps && !gaps.mfaPolicies) set('mfa', 'warn', `${ca.length} Conditional Access polic${ca.length === 1 ? 'y is' : 'ies are'} on, but none requires MFA for every app. See the Conditional Access tab.`);
    else set('mfa', 'ok', `${ca.length} Conditional Access polic${ca.length === 1 ? 'y is' : 'ies are'} on: ${ca.map((p) => p.name).join(', ')}.`);
  }
  else if (sec.securityDefaults === false && ca) set('mfa', 'bad', 'Security defaults are off and no Conditional Access policy is on, so nothing requires MFA.', { task: 'org-secdefaults', values: { state: 'on' } });
  else if (sec.securityDefaults === false && !ca) set('mfa', 'bad', "Security defaults are off, and Conditional Access couldn't be read (the tenant may not have Entra ID P1), so MFA probably isn't required.", { task: 'org-secdefaults', values: { state: 'on' } });
  else set('mfa', 'unknown', "The report couldn't read security defaults or Conditional Access.");

  // Admins with an MFA method.
  const users = new Map((d.users || []).map((u) => [u.id, u]));
  const adminIds = new Set((d.roles || []).flatMap((r) => (r.members || []).filter((m) => m.kind === 'user').map((m) => m.id)));
  const admins = [...adminIds].map((id) => users.get(id)).filter((u) => u && u.enabled);
  const known = admins.filter((u) => u.mfa);
  const noMfa = known.filter((u) => !u.mfa.registered);
  if (!admins.length || !known.length) set('adminMfa', needsLicence('mfa') && !known.length ? 'na' : 'unknown', "The report couldn't read the admins' sign-in methods.");
  else if (noMfa.length) set('adminMfa', 'bad', `No MFA method: ${noMfa.map((u) => u.name).join(', ')}.`);
  else set('adminMfa', 'ok', `All ${plural(known.length, 'admin')} checked have one.`);

  // How many Global Administrators.
  const ga = (d.roles || []).find((r) => r.name === 'Global Administrator');
  if (!ga) set('admins', 'unknown', "The report couldn't read admin roles.");
  else {
    const n = ga.members.filter((m) => m.kind === 'user').length;
    if (n > 4) set('admins', 'warn', `${n} Global Administrators. Microsoft recommends fewer than 5.`);
    else if (n < 2) set('admins', 'warn', `${n} Global Administrator. A second (break-glass) account avoids being locked out.`);
    else set('admins', 'ok', `${n} Global Administrators.`);
  }

  // Legacy authentication (old Outlook, IMAP, POP with just a password).
  if (sec.securityDefaults === true) set('legacy', 'ok', 'Security defaults block it.');
  else if (ca && ca.some((p) => /legacy|basic auth|old (sign|auth)/i.test(p.name))) set('legacy', 'ok', `Policy: ${ca.filter((p) => /legacy|basic auth|old (sign|auth)/i.test(p.name)).map((p) => p.name).join(', ')}.`);
  else if (ca) set('legacy', 'warn', "No policy that's on looks like it blocks old sign-in methods (going by the names). Check Conditional Access.", { task: 'org-calegacy', values: { state: 'report', exclude: 'yes' } });
  else if (sec.securityDefaults === false) set('legacy', 'warn', "Security defaults are off and Conditional Access couldn't be read, so old sign-in methods probably aren't blocked.", { task: 'org-secdefaults', values: { state: 'on' } });
  else set('legacy', 'unknown', "The report couldn't read Conditional Access.");

  // Global admins who also use the account day to day (it has a licence, so likely a mailbox).
  if (!ga) set('adminsSeparate', 'unknown', "The report couldn't read admin roles.");
  else {
    const daily = ga.members.filter((m) => m.kind === 'user').map((m) => users.get(m.id)).filter((u) => u && u.enabled && u.licences && u.licences.length);
    if (daily.length) set('adminsSeparate', 'warn', `Licensed, so probably used for email too: ${daily.map((u) => u.name).join(', ')}. A separate admin account without a mailbox is safer: phishing reaches mailboxes.`);
    else set('adminsSeparate', 'ok', 'No Global Administrator has a licence.');
  }

  // Accounts nobody signs in to (needs sign-in times: Entra ID P1).
  const allUsers = d.users || [];
  const signInsKnown = allUsers.some((u) => u.lastSignIn !== undefined);
  const unused = (u) => u.enabled && (!u.created || now - u.created > STALE_DAYS * DAY) && (!u.lastSignIn || now - u.lastSignIn > STALE_DAYS * DAY);
  if (!signInsKnown && needsLicence('signins')) {
    set('staleUsers', 'na', "Sign-in times need Entra ID P1, which this tenant doesn't have.");
    set('staleGuests', 'na', "Sign-in times need Entra ID P1, which this tenant doesn't have.");
  } else if (!signInsKnown) {
    set('staleUsers', 'unknown', "Sign-in times aren't available (they need Entra ID P1).", { task: 'user-stale', values: { days: '90' } });
    set('staleGuests', 'unknown', "Sign-in times aren't available (they need Entra ID P1).");
  } else {
    const members = allUsers.filter((u) => !u.guest && unused(u));
    const paid = members.filter((u) => u.licences && u.licences.length);
    if (members.length) set('staleUsers', 'warn', `${members.length} enabled account${members.length === 1 ? '' : 's'} not signed in for ${STALE_DAYS} days${paid.length ? `, ${paid.length} with a licence` : ''}: ${members.slice(0, 6).map((u) => u.name).join(', ')}${members.length > 6 ? '…' : ''}.`, { task: 'user-stale', values: { days: '90' } });
    else set('staleUsers', 'ok', `Every enabled account signed in within ${STALE_DAYS} days.`);
    const guests = allUsers.filter((u) => u.guest && unused(u));
    if (guests.length) set('staleGuests', 'warn', `${plural(guests.length, 'guest')} not signed in for ${STALE_DAYS} days: ${guests.slice(0, 6).map((u) => u.name).join(', ')}${guests.length > 6 ? '…' : ''}.`, { task: 'user-staleguests', values: { days: '90' } });
    else set('staleGuests', 'ok', allUsers.some((u) => u.guest) ? `Every guest signed in within ${STALE_DAYS} days.` : 'No guests.');
  }

  if (sec.appConsent == null) set('appConsent', 'unknown', "The report couldn't read the app settings.");
  else if (sec.appConsent === 'all') set('appConsent', 'warn', 'Users can give any app access to their mail and files. A common way in after a phishing email.', { task: 'org-appconsent', values: { state: 'low' } });
  else set('appConsent', 'ok', sec.appConsent === 'none' ? 'Only admins can approve apps.' : 'Users can only approve low-risk apps from verified publishers.');

  const INVITES = { everyone: 'Everyone, guests too', adminsGuestInvitersAndAllMembers: 'Admins and members', adminsAndGuestInviters: 'Admins and Guest Inviters', none: 'Nobody' };
  if (!sec.guestInvites) set('guestInvites', 'unknown', "The report couldn't read the guest settings.");
  else if (sec.guestInvites === 'everyone') set('guestInvites', 'warn', 'Guests can invite more guests, so outsiders can bring in other outsiders.', { task: 'org-guestinvites', values: { state: 'adminsGuestInvitersAndAllMembers' } });
  else set('guestInvites', 'ok', `Can invite guests: ${INVITES[sec.guestInvites] || sec.guestInvites}.`);

  const ms = d.mailSettings;
  if (!ms || ms.smtpAuthOff == null) set('smtpAuth', 'unknown', "The report couldn't read Exchange settings.");
  else if (ms.smtpAuthOff) set('smtpAuth', 'ok', 'Off for the organisation.');
  else set('smtpAuth', 'warn', 'On for every mailbox without its own setting. Turn it off and allow it only for mailboxes that need it.', { task: 'org-smtpauth', values: { state: 'off' } });

  if (!ms || ms.auditOn == null) set('audit', 'unknown', "The report couldn't read Exchange settings.");
  else if (ms.auditOn) set('audit', 'ok', 'On.');
  else set('audit', 'bad', 'Mailbox auditing is turned off for the organisation.', { task: 'org-mbxaudit', values: {} });

  if (!ms || ms.unifiedAudit == null) set('unifiedAudit', 'unknown', "The report couldn't read the audit log setting.");
  else if (ms.unifiedAudit) set('unifiedAudit', 'ok', 'On: admin and user activity can be searched in Purview.');
  else set('unifiedAudit', 'bad', 'Off: nothing is recorded to look back at after a problem.', { task: 'org-audit', values: {} });

  const checks = Array.isArray(d.mailChecks) ? d.mailChecks : [];
  if (!checks.length) set('mail', 'unknown', 'No mail domains were checked.');
  else {
    const fix = checks.filter((m) => m.status === 'FIX').map((m) => m.domain);
    const warn = checks.filter((m) => m.status === 'WARN').map((m) => m.domain);
    if (fix.length) set('mail', 'bad', `Needs fixing: ${fix.join(', ')}.`);
    else if (warn.length) set('mail', 'warn', `Could be better: ${warn.join(', ')}.`);
    else set('mail', 'ok', `${plural(checks.length, 'domain')} fine.`);
  }

  // DMARC set to quarantine or reject (p=none only watches).
  const withDmarc = checks.filter((m) => m.dmarc);
  if (!withDmarc.length) set('dmarc', 'unknown', 'No mail domains were checked.');
  else {
    const none = withDmarc.filter((m) => !m.dmarc.record).map((m) => m.domain);
    const watch = withDmarc.filter((m) => m.dmarc.record && !/^(quarantine|reject)$/i.test(m.dmarc.policy || '')).map((m) => m.domain);
    if (none.length) set('dmarc', 'bad', `No DMARC record: ${none.join(', ')}.${watch.length ? ` Only watching (p=none): ${watch.join(', ')}.` : ''} Use Mail check for the record to add.`);
    else if (watch.length) set('dmarc', 'warn', `Only watching (p=none), so spoofed mail still gets through: ${watch.join(', ')}. Use Mail check for the next step.`);
    else set('dmarc', 'ok', `Quarantine or reject on ${plural(withDmarc.length, 'domain')}.`);
  }

  // Mailboxes forwarding to addresses outside the tenant's domains.
  const own = new Set((d.domains || []).map((x) => String(x.name || '').toLowerCase()));
  const mbx = Array.isArray(d.mailboxes) ? d.mailboxes : [];
  if (!mbx.length) set('forwarding', 'unknown', "The report couldn't read mailboxes.");
  else {
    const out2 = mbx.filter((m) => m.forwardTo && m.forwardTo.includes('@') && own.size && !own.has(domainOf(m.forwardTo)));
    if (out2.length) set('forwarding', 'bad', `Forwarding outside: ${out2.map((m) => `${m.name} → ${m.forwardTo}`).join(', ')}.`, { task: 'mbx-rules', values: { mailbox: out2[0].address } });
    else set('forwarding', 'ok', 'No mailbox forwards outside.');
  }

  // Only licences that cost money: free ones and nonprofit grants on a blocked user cost nothing.
  const paid = new Set((d.licences || []).filter((l) => !l.free && !l.nonprofit && !isNonprofit(l.name) && l.subStatus !== 'Replaced').map((l) => l.name));
  const blocked = (d.users || []).filter((u) => !u.enabled && (u.licences || []).some((l) => paid.has(l) || !(d.licences || []).some((x) => x.name === l)));
  if (!(d.users || []).length) set('licences', 'unknown', "The report couldn't read users.");
  else if (blocked.length) set('licences', 'warn', `${blocked.length} blocked: ${blocked.slice(0, 6).map((u) => u.name).join(', ')}${blocked.length > 6 ? '…' : ''}.`);
  else set('licences', 'ok', 'None.');

  const s = d.secureScore;
  if (!s || !s.max) set('score', 'unknown', 'No Secure Score in the report.');
  else {
    const pct = Math.round((s.current / s.max) * 100);
    set('score', pct >= 60 ? 'ok' : pct >= 40 ? 'warn' : 'bad', `${pct}%.`);
  }

  // Signs of a compromised account: two or more different serious signs flag it (compromise.js).
  // Reports from before 2.8.0 have none of this, so the checks are left out for them.
  const w = weigh(d);
  // Not in the report at all: made before 2.8.0, or rebuilt from one ('info' notes: not recorded).
  const older = (k) => !d.threats || (d.noteKinds && d.noteKinds[k] === 'info');
  if (!w.anyRead) set('compromised', ['riskyUsers', 'alerts', 'audits', 'signInPlaces', 'inboxRules'].every(older) ? 'na' : 'unknown', "The report couldn't read sign-ins, inbox rules, risky users or alerts.");
  else {
    const flagged = w.accounts.filter((a) => a.level === 'flag');
    const check = w.accounts.filter((a) => a.level === 'check');
    if (flagged.length) set('compromised', 'bad', `Possibly compromised: ${flagged.map((a) => `${a.name} (${a.signs.filter((x) => x.serious).length} serious signs)`).join(', ')}. See the Threats tab.`);
    else if (check.length) set('compromised', 'warn', `One serious sign each, worth checking: ${check.map((a) => a.name).join(', ')}. See the Threats tab.`);
    else set('compromised', 'ok', 'No account has a serious sign.');
  }
  const alerts = d.threats && d.threats.alerts;
  if (older('alerts')) set('alerts', 'na', '');
  else if (!Array.isArray(alerts)) set('alerts', needsLicence('alerts') ? 'na' : 'unknown', "The report couldn't read Defender alerts.");
  else {
    const high = alerts.filter((a) => a.severity === 'high');
    const medium = alerts.filter((a) => a.severity === 'medium');
    if (high.length) set('alerts', 'bad', `${plural(high.length, 'high alert')} open: ${high.slice(0, 3).map((a) => a.title).join('; ')}.`);
    else if (medium.length) set('alerts', 'warn', `${plural(medium.length, 'medium alert')} open: ${medium.slice(0, 3).map((a) => a.title).join('; ')}.`);
    else set('alerts', 'ok', alerts.length ? `${plural(alerts.length, 'low or informational alert')} open.` : 'None open.');
  }

  return CHECKS.map((c) => ({ id: c.id, label: c.label, ...out[c.id] })).filter((c) => c.status !== 'na');
}

/**
 * Licences for the overview, with how many are spare and how many are on blocked users.
 * Free ones and nonprofit grants are included (to show them) but flagged, so they aren't
 * added up as wasted. [{ name, total, used, spare, blocked, free?, nonprofit? }]
 */
function licenceUse(d) {
  const blocked = new Map();
  for (const u of d.users || []) if (!u.enabled) for (const l of u.licences || []) blocked.set(l, (blocked.get(l) || 0) + 1);
  return (d.licences || [])
    .filter((l) => l.total > 0 && l.subStatus !== 'Replaced')
    .map((l) => ({
      name: l.name,
      total: l.total,
      used: l.used,
      spare: Math.max(0, l.total - l.used),
      blocked: blocked.get(l.name) || 0,
      ...(l.free ? { free: true } : {}),
      ...(l.nonprofit || isNonprofit(l.name) ? { nonprofit: true } : {}),
    }));
}

// Mailboxes 80% full or more, fullest first: [{ name, address, type, size, quota, pct }]
function mailboxUse(d) {
  const toBytes = (q) => {
    const m = /([\d.,]+)\s*(KB|MB|GB|TB)/i.exec(String(q || ''));
    return m ? parseFloat(m[1].replace(/,/g, '')) * 1024 ** { KB: 1, MB: 2, GB: 3, TB: 4 }[m[2].toUpperCase()] : 0;
  };
  return (Array.isArray(d.mailboxes) ? d.mailboxes : [])
    .map((m) => ({ name: m.name, address: m.address, type: m.type, size: m.size, quota: toBytes(m.quota) }))
    .filter((m) => m.size && m.quota)
    .map((m) => ({ ...m, pct: Math.round((m.size / m.quota) * 100) }))
    .filter((m) => m.pct >= 80)
    .sort((a, b) => b.pct - a.pct)
    .slice(0, 20);
}

// Paid licences and trials with a renewal or end date: [{ name, at, trial, total, state, autoRenew, billedTo }]
// autoRenew: true / false from Microsoft's billing, or null when it isn't known.
// For an expired licence, `at` is Microsoft's next step for it (turned off, then deleted).
// One line per subscription in use (a licence bought several times renews on several dates),
// or per licence when Microsoft gave no subscriptions.
function renewals(d) {
  const now = d.generatedAt || Date.now();
  const out = [];
  for (const l of d.licences || []) {
    if ((l.free && !l.trial) || l.subStatus === 'Replaced') continue;
    const state = l.subStatus === 'Expired' || /suspended/i.test(l.status || '') ? 'expired' : l.subStatus === 'Warning' || /warning/i.test(l.status || '') ? 'lapsing' : '';
    const live = (l.subs || []).filter((x) => !x.ended && x.next);
    if (live.length && !state) {
      // Subscriptions renewing the same day are one line, with their seats added up.
      const byDay = new Map();
      for (const x of live) {
        if (x.next < now - 60 * DAY) continue;
        const ar = x.autoRenew == null ? null : !!x.autoRenew;
        const k = `${new Date(x.next).toDateString()}|${x.trial ? 1 : 0}|${/warning/i.test(x.status) ? 1 : 0}|${ar}`;
        const e = byDay.get(k);
        if (e) e.total += x.seats;
        else byDay.set(k, { name: l.name, at: x.next, trial: !!x.trial, total: x.seats, state: /warning/i.test(x.status) ? 'lapsing' : '', autoRenew: ar, billedTo: x.billedTo || '' });
      }
      out.push(...byDay.values());
    } else if (l.nextDate && l.nextDate >= now - 60 * DAY) {
      out.push({ name: l.name, at: l.nextDate, trial: !!l.trial, total: l.total || 0, state });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

// Secure Score history, a point a week (plus the newest), to keep report summaries small.
function weeklyScores(history = []) {
  const out = [];
  let last = -Infinity;
  for (const p of history) {
    if (p.at - last >= 6.5 * 864e5) {
      out.push([p.at, p.pct]);
      last = p.at;
    }
  }
  const newest = history[history.length - 1];
  if (newest && (!out.length || out[out.length - 1][0] !== newest.at)) out.push([newest.at, newest.pct]);
  return out;
}

module.exports = { baseline, licenceUse, weeklyScores, mailboxUse, renewals, CHECKS };
