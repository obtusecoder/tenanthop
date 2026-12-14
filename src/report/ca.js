'use strict';
// Conditional Access gaps: admins MFA doesn't reach, the emergency access account, and policies
// left in report-only. Used by the Conditional Access tab and by the MFA check on the Overview.

const DAY = 864e5;

// Roles that aren't admin roles, so MFA policies for admins rightly leave them out. Directory
// Synchronization Accounts is Entra Connect's own sync account, kept out of MFA on purpose.
const NOT_ADMIN = new Set(['Directory Readers', 'Directory Synchronization Accounts', 'On Premises Directory Sync Account', 'Guest Inviter', 'Message Center Reader', 'Message Center Privacy Reader', 'Reports Reader', 'Usage Summary Reports Reader', 'Restricted Guest User', 'Guest User', 'User']);

// Policies that require MFA for every app, whenever someone signs in (not just from some places
// or apps): the ones that protect an admin's account.
const mfaPolicies = (pols) => pols.filter((p) => p.state === 'On' && p.ids && p.ids.mfa && p.ids.allApps && !p.ids.conditional);

const covers = (p, u) =>
  p.ids.allUsers || p.ids.includeUsers.includes(u.id) || p.ids.includeRoles.some((r) => u.roles.includes(r)) || (p.ids.includeGroupMembers || []).includes(u.id);
const leftOut = (p, u) => p.ids.excludeUsers.includes(u.id) || p.ids.excludeRoles.some((r) => u.roles.includes(r)) || (p.ids.excludeGroupMembers || []).includes(u.id);

/**
 * @returns {null | { protectedAdmins, unprotected: [{ name, why }], emergency: [names], noEmergency: boolean, reportOnly: [{ name, since }] }}
 * null when there's nothing to judge: no policies with detail (older reports), or security defaults on.
 */
function caGaps(d) {
  const sec = d.security || {};
  const pols = Array.isArray(sec.caPolicies) ? sec.caPolicies.filter((p) => p.ids) : [];
  if (!pols.length || sec.securityDefaults === true) return null;
  const now = d.generatedAt || Date.now();
  const users = new Map((d.users || []).map((u) => [u.id, u]));
  const byUser = new Map();
  for (const r of d.roles || []) {
    if (NOT_ADMIN.has(r.name)) continue;
    for (const m of r.members || []) {
      if (m.kind !== 'user') continue;
      const u = users.get(m.id);
      if (!u || !u.enabled) continue;
      const e = byUser.get(m.id) || { id: m.id, name: u.name, roles: [], ga: false };
      if (r.templateId) e.roles.push(r.templateId);
      if (r.name === 'Global Administrator') e.ga = true;
      byUser.set(m.id, e);
    }
  }
  const admins = [...byUser.values()];
  const mfa = mfaPolicies(pols);
  const on = pols.filter((p) => p.state === 'On');
  const unprotected = [];
  const candidates = [];
  for (const a of admins) {
    if (mfa.some((p) => covers(p, a) && !leftOut(p, a))) continue;
    const excludedFrom = mfa.filter((p) => covers(p, a) && leftOut(p, a));
    const outOfAll = on.filter((p) => covers(p, a)).every((p) => leftOut(p, a));
    const why = excludedFrom.length ? `left out of ${excludedFrom.map((p) => p.name).join(', ')}` : 'not included in any policy that requires MFA';
    if (a.ga && excludedFrom.length && outOfAll) candidates.push({ name: a.name, why });
    else unprotected.push({ name: a.name, why });
  }
  // One or two Global Admins left out of every policy is Microsoft's advice for emergency access;
  // more than that is a gap.
  const emergency = mfa.length && candidates.length <= 2 ? candidates.map((c) => c.name) : [];
  if (!emergency.length) unprotected.push(...candidates);
  const reportOnly = pols.filter((p) => p.state === 'Report only' && p.modified && now - p.modified > 90 * DAY).map((p) => ({ name: p.name, since: p.modified }));
  return {
    mfaPolicies: mfa.length,
    protectedAdmins: admins.length - unprotected.length - emergency.length,
    unprotected,
    emergency,
    noEmergency: mfa.length > 0 && !emergency.length,
    reportOnly,
  };
}

module.exports = { caGaps };
