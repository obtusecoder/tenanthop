'use strict';
// Plain helpers for signing in to Microsoft for a tenant report (no Electron here,
// so they can be tested). The sign-in itself happens in report/signin.js.
//
// Two Microsoft-owned public apps are used, the same ones Microsoft's own
// PowerShell modules use, so nothing has to be registered in the tenant:
//  - Microsoft Graph Command Line Tools: users, groups, licences, roles, devices.
//    The first time, an admin accepts its permissions once for the tenant.
//  - Microsoft Exchange REST API Based PowerShell: mailboxes and mail settings.
//  - Microsoft Azure PowerShell: billing (who's billed, the card, auto-renew). It's one of
//    Microsoft's own apps that every tenant already trusts, so there's no permissions screen.

const crypto = require('crypto');

const GRAPH_CLIENT_ID = '14d82eec-204b-4c2f-b7e8-296a70dab67e';
const EXO_CLIENT_ID = 'fb78d390-0c51-40cd-8e17-fdbfab77341b';
const AZURE_CLIENT_ID = '1950a258-227b-4e31-a9cf-717495945fc2';

// Read-only permissions the report needs, asked for together so consent is a single click.
const GRAPH_SCOPES = [
  'https://graph.microsoft.com/Directory.Read.All',
  'https://graph.microsoft.com/UserAuthenticationMethod.Read.All',
  'https://graph.microsoft.com/AuditLog.Read.All',
  'https://graph.microsoft.com/Policy.Read.All',
  'https://graph.microsoft.com/Reports.Read.All',
  'https://graph.microsoft.com/DeviceManagementManagedDevices.Read.All',
  'https://graph.microsoft.com/SecurityEvents.Read.All', // Secure Score (added in 1.3.1: asks for consent once more)
  // Added in 2.8.0, so each tenant asks for consent once more: signs of a compromised account,
  // Defender alerts, and SharePoint sharing settings.
  'https://graph.microsoft.com/IdentityRiskyUser.Read.All',
  'https://graph.microsoft.com/SecurityAlert.Read.All',
  'https://graph.microsoft.com/SharePointTenantSettings.Read.All',
  'openid',
  'profile',
];
const EXO_SCOPES = ['https://outlook.office365.com/.default', 'openid', 'profile'];
const BILLING_SCOPES = ['https://management.azure.com/.default', 'openid', 'profile'];

const NATIVE_REDIRECT = 'https://login.microsoftonline.com/common/oauth2/nativeclient';
const LOCAL_REDIRECT = 'http://localhost';

const CLIENTS = {
  graph: { clientId: GRAPH_CLIENT_ID, scope: GRAPH_SCOPES.join(' '), redirects: [LOCAL_REDIRECT, NATIVE_REDIRECT] },
  exchange: { clientId: EXO_CLIENT_ID, scope: EXO_SCOPES.join(' '), redirects: [NATIVE_REDIRECT, LOCAL_REDIRECT] },
  billing: { clientId: AZURE_CLIENT_ID, scope: BILLING_SCOPES.join(' '), redirects: [LOCAL_REDIRECT, NATIVE_REDIRECT] },
};

const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function pkcePair() {
  const verifier = b64url(crypto.randomBytes(32));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

// Which directory to sign in to: the tenant ID if known, otherwise its domain.
function authority(tenant) {
  const id = String((tenant && tenant.tenantId) || '').trim();
  if (/^[0-9a-f-]{36}$/i.test(id)) return id.toLowerCase();
  const dom = String((tenant && tenant.domain) || '').trim().toLowerCase();
  if (/^[a-z0-9.-]+\.[a-z]{2,}$/.test(dom)) return dom;
  const email = String((tenant && tenant.email) || '');
  const at = email.lastIndexOf('@');
  if (at > 0 && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(email.slice(at + 1))) return email.slice(at + 1).toLowerCase();
  return 'organizations';
}

function authorizeUrl({ tenant, clientId, scope, redirectUri, state, challenge, loginHint }) {
  const u = new URL(`https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/authorize`);
  u.searchParams.set('client_id', clientId);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('redirect_uri', redirectUri);
  u.searchParams.set('response_mode', 'query');
  u.searchParams.set('scope', scope);
  u.searchParams.set('state', state);
  u.searchParams.set('code_challenge', challenge);
  u.searchParams.set('code_challenge_method', 'S256');
  if (loginHint) u.searchParams.set('login_hint', loginHint);
  return u.toString();
}

/**
 * Looks at a URL the sign-in window is about to open.
 * @returns null (not ours), {code} or {error, description}
 */
function parseRedirect(url, redirectUri, state) {
  let u;
  let r;
  try {
    u = new URL(url);
    r = new URL(redirectUri);
  } catch {
    return null;
  }
  if (u.protocol !== r.protocol || u.hostname !== r.hostname || u.pathname.replace(/\/$/, '') !== r.pathname.replace(/\/$/, '')) return null;
  const p = u.searchParams;
  if (!p.has('code') && !p.has('error')) return null;
  if (p.get('state') !== state) return { error: 'state_mismatch', description: 'The sign-in reply did not match this request.' };
  if (p.has('error')) return { error: p.get('error'), description: p.get('error_description') || '' };
  return { code: p.get('code') };
}

function decodeJwt(token) {
  try {
    const part = String(token).split('.')[1];
    return JSON.parse(Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
  } catch {
    return {};
  }
}

async function redeemCode({ tenant, clientId, scope, redirectUri, code, verifier }, fetchFn) {
  const body = new URLSearchParams({
    client_id: clientId,
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
    code_verifier: verifier,
    scope,
  });
  const res = await fetchFn(`https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  let json = {};
  try {
    json = await res.json();
  } catch {
    /* handled below */
  }
  if (!res.ok || !json.access_token) {
    const e = new Error('REPORT_SIGNIN_FAILED');
    e.detail = json.error_description || json.error || `HTTP ${res.status}`;
    throw e;
  }
  const claims = decodeJwt(json.access_token);
  return {
    accessToken: json.access_token,
    expiresAt: Date.now() + (Number(json.expires_in) || 3600) * 1000,
    tid: claims.tid || '',
    upn: claims.upn || claims.unique_name || claims.preferred_username || '',
  };
}

// Friendlier text for the sign-in errors people actually hit.
function describeSignInError(error, description = '') {
  const d = String(description);
  if (error === 'access_denied' || /AADSTS65004/.test(d)) return 'The permissions request was declined, so the report could not run.';
  if (/AADSTS90094|AADSTS90008|AADSTS65001/.test(d)) return 'An admin of this tenant needs to accept the report permissions first. Sign in with a Global Administrator account.';
  if (/AADSTS50020|AADSTS50034/.test(d)) return 'This account does not belong to the tenant.';
  if (/AADSTS53003/.test(d)) return 'A Conditional Access policy in this tenant blocked the sign-in for the report.';
  if (/AADSTS700016/.test(d)) return 'Microsoft refused the sign-in app for this tenant.';
  if (/AADSTS90002/.test(d)) return "Microsoft couldn't find this tenant. Check its domain and tenant ID (Look up fills in the right ones).";
  const code = /AADSTS\d+/.exec(d);
  return code ? `Microsoft refused the sign-in (${code[0]}).` : 'Microsoft refused the sign-in.';
}

// The AADSTS code in an error, such as 'AADSTS90002', or ''.
function aadstsCode(text) {
  const m = /AADSTS\d+/.exec(String(text || ''));
  return m ? m[0] : '';
}

module.exports = {
  aadstsCode,
  CLIENTS,
  GRAPH_CLIENT_ID,
  EXO_CLIENT_ID,
  NATIVE_REDIRECT,
  LOCAL_REDIRECT,
  pkcePair,
  authority,
  authorizeUrl,
  parseRedirect,
  decodeJwt,
  redeemCode,
  describeSignInError,
};
