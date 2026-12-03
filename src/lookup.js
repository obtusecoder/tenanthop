'use strict';
// Looks up a Microsoft 365 tenant from a domain name using Microsoft's public
// sign-in information (no sign-in, no app registration, nothing about you is sent
// except the domain you typed).
//
//   https://login.microsoftonline.com/<domain>/v2.0/.well-known/openid-configuration
//
// For a real tenant this returns an "issuer" containing the tenant ID (a GUID).

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function cleanDomain(input) {
  let d = String(input || '').trim().toLowerCase();
  if (d.includes('@')) d = d.split('@').pop(); // an email address works too
  d = d.replace(/^https?:\/\//, '').split(/[/?#]/)[0];
  return /^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(d) ? d : null;
}

/**
 * @returns {Promise<{found: true, tenantId, domain, region} | {found: false, domain}>}
 * Throws LOOKUP_FAILED when Microsoft can't be reached, BAD_DOMAIN for nonsense input.
 */
async function lookupTenant(input, fetchFn) {
  const domain = cleanDomain(input);
  if (!domain) throw new Error('BAD_DOMAIN');
  let res;
  try {
    res = await fetchFn(`https://login.microsoftonline.com/${encodeURIComponent(domain)}/v2.0/.well-known/openid-configuration`, {
      headers: { Accept: 'application/json' },
    });
  } catch {
    throw new Error('LOOKUP_FAILED');
  }
  if (res.status === 400 || res.status === 404) return { found: false, domain };
  if (!res.ok) throw new Error('LOOKUP_FAILED');
  let body;
  try {
    body = await res.json();
  } catch {
    throw new Error('LOOKUP_FAILED');
  }
  const m = /^https:\/\/login\.microsoftonline\.com\/([^/]+)\/v2\.0\/?$/.exec(String(body.issuer || ''));
  if (!m || !GUID.test(m[1])) return { found: false, domain };
  return { found: true, tenantId: m[1].toLowerCase(), domain, region: String(body.tenant_region_scope || '') };
}

module.exports = { lookupTenant, cleanDomain, GUID };
