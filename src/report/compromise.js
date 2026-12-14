'use strict';
// Weighs up the signs of a compromised account from a report's data.
//
// Serious signs: an inbox rule that sends mail outside the company or hides it, the mailbox
// forwarding outside, Microsoft rating the user risky (medium or high), an open medium or high
// Defender alert about them, or a sign-in from a country the company doesn't sign in from.
// Minor signs: a new sign-in method, a password reset, an admin role added, an app approved, a
// low-risk rating or a low alert. These happen for ordinary reasons all the time.
//
// An account is "possibly compromised" only with two or more different serious signs. One
// serious sign (with or without minor ones) is "worth checking". Minor signs never flag an
// account on their own; they're listed with it as context, and in Recent account changes.

const HIDE_FOLDERS = /^(.*[\\/])?(rss feeds|rss subscriptions|conversation history|archive|deleted items|junk e-?mail|notes)$/i;
const MONEY_WORDS = /invoice|payment|bank|wire|transfer|remittance|account details|iban|sort code|payroll|hacked|phish|password|security|suspicious|compromised|virus/i;
const ODD_NAME = /^[\s.,;:'"`~\-_!?*#]*$|^.$/;

const uniq = (xs) => [...new Set(xs)];
const emailsIn = (s) => (String(s).match(/[A-Z0-9._%+'-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) || []).map((x) => x.toLowerCase());

function internalDomains(d) {
  return (d.domains || []).map((x) => String(x.name || '').toLowerCase()).filter(Boolean);
}
const isOutside = (addr, domains) => {
  const host = addr.split('@')[1] || '';
  return !domains.some((dm) => host === dm || host.endsWith(`.${dm}`));
};

// What makes an inbox rule suspicious, in words (empty: it isn't).
function ruleSigns(r, domains) {
  const out = [];
  const outside = uniq(r.sendsTo.flatMap(emailsIn).filter((a) => isOutside(a, domains)));
  if (outside.length) out.push({ kind: 'forwardRule', serious: true, text: `Inbox rule "${r.name || '(no name)'}" sends mail to ${outside.join(', ')}, outside the company` });
  const hidden = r.deletes || (HIDE_FOLDERS.test(r.moveTo || '') && (r.markRead || r.words.some((w) => MONEY_WORDS.test(w)) || ODD_NAME.test(r.name || '')));
  if (hidden) {
    const how = r.deletes ? 'deletes' : `moves to ${r.moveTo.replace(/^.*[\\/]/, '')}${r.markRead ? ' and marks as read' : ''}`;
    const which = r.words.length ? `mail about ${r.words.slice(0, 5).join(', ')}` : r.from.length ? `mail from ${r.from.slice(0, 3).join(', ')}` : 'mail';
    out.push({ kind: 'hideRule', serious: true, text: `Inbox rule "${r.name || '(no name)'}" ${how} ${which}` });
  }
  return out;
}

const day = (ms) => (ms ? new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '');

/**
 * @returns {{ accounts: Array<{ upn, name, level: 'flag'|'check', signs: Array<{kind, serious, text}> }>,
 *   rules: Array<rule & { signs }>, read: { rules, risky, alerts, audits, signIns }, anyRead: boolean }}
 */
function weigh(d) {
  const t = d.threats || {};
  const domains = internalDomains(d);
  const byUpn = new Map();
  const names = new Map();
  for (const u of d.users || []) if (u.upn) names.set(u.upn.toLowerCase(), u.name);
  for (const m of d.mailboxes || []) for (const a of [m.upn, m.address]) if (a && !names.has(a.toLowerCase())) names.set(a.toLowerCase(), m.name);
  const ids = new Map((d.users || []).map((u) => [u.id, String(u.upn || '').toLowerCase()]));
  const add = (upn, sign) => {
    const k = String(upn || '').toLowerCase();
    if (!k) return;
    const e = byUpn.get(k) || { upn: k, name: names.get(k) || k, signs: [] };
    if (!e.signs.some((s) => s.text === sign.text)) e.signs.push(sign);
    byUpn.set(k, e);
  };

  // Inbox rules
  const rules = [];
  for (const r of Array.isArray(t.inboxRules) ? t.inboxRules : []) {
    if (!r.enabled) continue;
    const signs = ruleSigns(r, domains);
    if (!signs.length) continue;
    rules.push({ ...r, signs });
    for (const s of signs) add(r.upn, s);
  }
  // Mailbox forwarding
  for (const m of d.mailboxes || []) {
    const outside = emailsIn(m.forwardTo || '').filter((a) => isOutside(a, domains));
    if (outside.length) add(m.upn || m.address, { kind: 'forwarding', serious: true, text: `The mailbox forwards all mail to ${outside.join(', ')}${m.keepCopy ? ' (keeping a copy)' : ''}` });
  }
  // Risky users
  for (const r of Array.isArray(t.riskyUsers) ? t.riskyUsers : []) {
    const upn = r.upn || ids.get(r.id);
    const level = r.state === 'confirmedCompromised' ? 'confirmed compromised' : r.level;
    const serious = r.state === 'confirmedCompromised' || r.level === 'high' || r.level === 'medium';
    add(upn, { kind: serious ? 'risky' : 'riskLow', serious, text: `Microsoft rates the user's risk ${level || 'as raised'}${r.at ? ` (${day(r.at)})` : ''}` });
  }
  // Defender alerts
  for (const a of Array.isArray(t.alerts) ? t.alerts : []) {
    const serious = a.severity === 'high' || a.severity === 'medium';
    for (const u of a.users || []) add(/@/.test(u) ? u : ids.get(u), { kind: serious ? 'alert' : 'alertLow', serious, text: `Open ${a.severity} alert: ${a.title} (${day(a.created)})` });
  }
  // Sign-ins from somewhere unusual
  const s = t.signIns;
  for (const e of s && Array.isArray(s.unusual) ? s.unusual : []) {
    add(e.upn, { kind: 'country', serious: true, text: `Signed in from ${e.city ? `${e.city}, ` : ''}${e.country}, where the company doesn't normally sign in (${day(e.last)}, ${e.count === 1 ? 'once' : `${e.count} times`})` });
  }
  // Minor: recent account changes
  const WORDS = { role: (a) => `Given the ${a.what || 'an admin'} role by ${a.by || 'someone'}`, consent: (a) => `Approved an app's access to their account: ${a.what || 'an app'}`, method: () => 'Added a new sign-in method', methodRemoved: () => 'Removed a sign-in method', passwordReset: (a) => `Password reset${a.by && a.by.toLowerCase() !== a.user ? ` by ${a.by}` : ''}`, passwordChanged: () => 'Changed their password' };
  for (const a of Array.isArray(t.audits) ? t.audits : []) {
    if (!WORDS[a.kind]) continue;
    add(a.user, { kind: a.kind === 'passwordChanged' ? 'passwordReset' : a.kind, serious: false, text: `${WORDS[a.kind](a)} (${day(a.at)})` });
  }

  const accounts = [];
  for (const e of byUpn.values()) {
    const serious = new Set(e.signs.filter((x) => x.serious).map((x) => x.kind));
    if (!serious.size) continue; // minor signs alone never list an account
    e.level = serious.size >= 2 ? 'flag' : 'check';
    e.signs.sort((a, b) => Number(b.serious) - Number(a.serious));
    accounts.push(e);
  }
  accounts.sort((a, b) => (a.level === b.level ? b.signs.length - a.signs.length : a.level === 'flag' ? -1 : 1));
  const read = {
    rules: Array.isArray(t.inboxRules),
    risky: Array.isArray(t.riskyUsers),
    alerts: Array.isArray(t.alerts),
    audits: Array.isArray(t.audits),
    signIns: !!(s && Array.isArray(s.unusual)),
  };
  return { accounts, rules, read, anyRead: Object.values(read).some(Boolean) };
}

module.exports = { weigh, ruleSigns };
