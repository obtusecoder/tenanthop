'use strict';
// The security baseline: the same checks for every tenant, from its report, so tenants can
// be compared side by side. Each check is ok, warn, bad, or unknown (the report couldn't
// tell: no permission, no licence for it, or the part failed).
//
// fix: a PowerShell job (and its values) that sorts it, where TenantHop has one.

const CHECKS = [
  { id: 'mfa', label: 'MFA required' },
  { id: 'adminMfa', label: 'Admins have MFA' },
  { id: 'admins', label: 'Global admins (2 to 4)' },
  { id: 'legacy', label: 'Old sign-in methods blocked' },
  { id: 'smtpAuth', label: 'SMTP AUTH off' },
  { id: 'audit', label: 'Mailbox auditing on' },
  { id: 'mail', label: 'SPF, DKIM and DMARC' },
  { id: 'forwarding', label: 'No forwarding outside' },
  { id: 'licences', label: 'No licences on blocked users' },
  { id: 'score', label: 'Secure Score 60% or more' },
];

const domainOf = (a) => String(a || '').split('@')[1]?.toLowerCase() || '';

function baseline(d) {
  const out = {};
  const set = (id, status, detail, fix) => (out[id] = { status, detail, ...(fix ? { fix } : {}) });
  const sec = d.security || {};
  const ca = Array.isArray(sec.caPolicies) ? sec.caPolicies.filter((p) => p.state === 'On') : null;

  // MFA for everyone: security defaults, or Conditional Access (only the policy names are
  // known, so any policy that's on counts; check them in Entra).
  if (sec.securityDefaults === true) set('mfa', 'ok', 'Security defaults are on.');
  else if (ca && ca.length) set('mfa', 'ok', `${ca.length} Conditional Access polic${ca.length === 1 ? 'y is' : 'ies are'} on: ${ca.map((p) => p.name).join(', ')}.`);
  else if (sec.securityDefaults === false && ca) set('mfa', 'bad', 'Security defaults are off and no Conditional Access policy is on, so nothing requires MFA.');
  else set('mfa', 'unknown', "The report couldn't read security defaults or Conditional Access.");

  // Admins with an MFA method.
  const users = new Map((d.users || []).map((u) => [u.id, u]));
  const adminIds = new Set((d.roles || []).flatMap((r) => (r.members || []).filter((m) => m.kind === 'user').map((m) => m.id)));
  const admins = [...adminIds].map((id) => users.get(id)).filter((u) => u && u.enabled);
  const known = admins.filter((u) => u.mfa);
  const noMfa = known.filter((u) => !u.mfa.registered);
  if (!admins.length || !known.length) set('adminMfa', 'unknown', "The report couldn't read the admins' sign-in methods.");
  else if (noMfa.length) set('adminMfa', 'bad', `No MFA method: ${noMfa.map((u) => u.name).join(', ')}.`);
  else set('adminMfa', 'ok', `All ${known.length} admin${known.length === 1 ? '' : 's'} checked have one.`);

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
  else if (ca) set('legacy', 'warn', "No policy that's on looks like it blocks old sign-in methods (going by the names). Check Conditional Access.");
  else set('legacy', 'unknown', "The report couldn't read Conditional Access.");

  const ms = d.mailSettings;
  if (!ms || ms.smtpAuthOff == null) set('smtpAuth', 'unknown', "The report couldn't read Exchange settings.");
  else if (ms.smtpAuthOff) set('smtpAuth', 'ok', 'Off for the organisation.');
  else set('smtpAuth', 'warn', 'On for every mailbox without its own setting. Turn it off and allow it only for mailboxes that need it.', { task: 'org-smtpauth', values: { state: 'off' } });

  if (!ms || ms.auditOn == null) set('audit', 'unknown', "The report couldn't read Exchange settings.");
  else if (ms.auditOn) set('audit', 'ok', 'On.');
  else set('audit', 'bad', 'Mailbox auditing is turned off for the organisation.', { task: 'org-mbxaudit', values: {} });

  const checks = Array.isArray(d.mailChecks) ? d.mailChecks : [];
  if (!checks.length) set('mail', 'unknown', 'No mail domains were checked.');
  else {
    const fix = checks.filter((m) => m.status === 'FIX').map((m) => m.domain);
    const warn = checks.filter((m) => m.status === 'WARN').map((m) => m.domain);
    if (fix.length) set('mail', 'bad', `Needs fixing: ${fix.join(', ')}.`);
    else if (warn.length) set('mail', 'warn', `Could be better: ${warn.join(', ')}.`);
    else set('mail', 'ok', `${checks.length} domain${checks.length === 1 ? '' : 's'} fine.`);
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

  const blocked = (d.users || []).filter((u) => !u.enabled && u.licences && u.licences.length);
  if (!(d.users || []).length) set('licences', 'unknown', "The report couldn't read users.");
  else if (blocked.length) set('licences', 'warn', `${blocked.length} blocked: ${blocked.slice(0, 6).map((u) => u.name).join(', ')}${blocked.length > 6 ? '…' : ''}.`);
  else set('licences', 'ok', 'None.');

  const s = d.secureScore;
  if (!s || !s.max) set('score', 'unknown', 'No Secure Score in the report.');
  else {
    const pct = Math.round((s.current / s.max) * 100);
    set('score', pct >= 60 ? 'ok' : pct >= 40 ? 'warn' : 'bad', `${pct}%.`);
  }

  return CHECKS.map((c) => ({ id: c.id, label: c.label, ...out[c.id] }));
}

/**
 * Licences for the overview: paid ones only, with how many are spare and how many are on
 * blocked users. [{ name, total, used, spare, blocked }]
 */
function licenceUse(d) {
  const blocked = new Map();
  for (const u of d.users || []) if (!u.enabled) for (const l of u.licences || []) blocked.set(l, (blocked.get(l) || 0) + 1);
  return (d.licences || [])
    .filter((l) => !l.free && l.total > 0)
    .map((l) => ({ name: l.name, total: l.total, used: l.used, spare: Math.max(0, l.total - l.used), blocked: blocked.get(l.name) || 0 }));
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

module.exports = { baseline, licenceUse, weeklyScores, CHECKS };
