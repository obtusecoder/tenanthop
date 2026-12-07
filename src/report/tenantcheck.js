'use strict';
// Is the organisation Microsoft answered for the tenant the report was asked for?
//
// A report signs in with the saved tenant ID, else the saved domain, else the admin email's
// domain. When the admin account belongs to another organisation (an MSP's own account, say)
// and nothing better is saved, Microsoft can hand over that organisation instead. So:
//   - a saved tenant ID must match the one signed in to;
//   - with no tenant ID saved, one of the saved domains must be among its domains.
// Without either there is nothing to check against; the report says which organisation it read.

const norm = (s) => String(s || '').trim().toLowerCase();

/**
 * @returns {{ ok: true, tenantId: string } | { ok: false, why: string }}
 *   tenantId: the tenant read (to save when none was saved)
 */
function checkTenant({ savedTenantId = '', savedDomains = [], tokenTid = '', orgId = '', orgName = '', orgDomains = [] }) {
  const actual = norm(orgId || tokenTid);
  const saved = norm(savedTenantId);
  const who = orgName ? `${orgName} (${actual})` : actual || 'another organisation';
  if (saved && actual && saved !== actual) {
    return { ok: false, why: `Microsoft signed in to ${who}, but this tenant's saved tenant ID is ${saved}. Check the tenant ID and admin account in Edit.` };
  }
  if (!saved) {
    const mine = savedDomains.map(norm).filter(Boolean);
    const theirs = new Set(orgDomains.map(norm).filter(Boolean));
    if (mine.length && theirs.size && !mine.some((d) => theirs.has(d))) {
      return { ok: false, why: `Microsoft signed in to ${who}, which doesn't have ${mine.join(' or ')}. Check the domain and admin account in Edit, or add the tenant ID.` };
    }
  }
  return { ok: true, tenantId: actual };
}

module.exports = { checkTenant };
