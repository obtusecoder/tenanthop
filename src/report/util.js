'use strict';
// Small things the report steps share: limits, sign-in method names, and helpers for dates, sizes, lists and error messages.

const MAX_MAILBOX_STATS = 2000;
const MAX_GROUP_COUNTS = 5000;
const STALE_DAYS = 90;
const DAY = 864e5;

const GRAPH_METHODS = {
  microsoftAuthenticatorAuthenticationMethod: 'Authenticator app',
  phoneAuthenticationMethod: 'Phone',
  fido2AuthenticationMethod: 'Passkey',
  softwareOathAuthenticationMethod: 'Authenticator code',
  hardwareOathAuthenticationMethod: 'Hardware token',
  windowsHelloForBusinessAuthenticationMethod: 'Windows Hello',
  temporaryAccessPassAuthenticationMethod: 'Temporary Access Pass',
  platformCredentialAuthenticationMethod: 'Platform sign-in',
  qrCodePinAuthenticationMethod: 'QR code',
  emailAuthenticationMethod: 'Email (password reset only)',
};
const REG_METHODS = {
  microsoftAuthenticatorPush: 'Authenticator app',
  microsoftAuthenticatorPasswordless: 'Authenticator (passwordless)',
  softwareOneTimePasscode: 'Authenticator code',
  hardwareOneTimePasscode: 'Hardware token',
  mobilePhone: 'Phone',
  alternateMobilePhone: 'Phone',
  officePhone: 'Office phone',
  fido2: 'Passkey',
  passKeyDeviceBound: 'Passkey',
  passKeyDeviceBoundAuthenticator: 'Passkey (Authenticator)',
  passKeyDeviceBoundWindowsHello: 'Passkey (Windows Hello)',
  windowsHelloForBusiness: 'Windows Hello',
  macOsSecureEnclaveKey: 'Platform sign-in',
  temporaryAccessPass: 'Temporary Access Pass',
  email: 'Email (password reset only)',
  securityQuestion: 'Security questions (password reset only)',
  appPassword: 'App password',
};
const NOT_MFA = new Set(['Email (password reset only)', 'Security questions (password reset only)', 'App password', 'Temporary Access Pass']);

function uniq(list) {
  return [...new Set(list.filter(Boolean))];
}

// Exchange returns dates as ISO text or "/Date(1700000000000)/".
function toMs(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return v;
  const m = /\/Date\((-?\d+)/.exec(String(v));
  if (m) return Number(m[1]);
  const t = Date.parse(v);
  return Number.isFinite(t) && t > 0 ? t : null;
}

// "1.234 GB (1,325,000,000 bytes)" -> 1325000000
function toBytes(v) {
  if (v == null) return null;
  if (typeof v === 'number') return v;
  if (typeof v === 'object' && v.Value != null) return toBytes(v.Value);
  const m = /\(([\d,]+) bytes\)/.exec(String(v));
  if (m) return Number(m[1].replace(/,/g, ''));
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

// Microsoft's Secure Score texts come as small pieces of HTML: keep the words, lines and list points.
function plainText(html, max = 2000) {
  const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
  return String(html || '')
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\s*li[^>]*>/gi, '\n• ')
    .replace(/<\/\s*(p|div|li|ol|ul|h\d)\s*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#39|[a-z]+);/gi, (m, e) => ENT[e.toLowerCase()] ?? m)
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\n+•/g, '\n•') // list points on consecutive lines
    .trim()
    .slice(0, max);
}

const asList = (v) => (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]);

// Why a part is missing: 'licence' (the tenant doesn't have it), 'permission'
// (the account can't read it), 'error' (Microsoft failed) or 'info' (shown, but trimmed).
function errorKind(e, key) {
  if (e && e.code === 'NOT_RECORDED') return 'info';
  const status = e && e.status;
  const code = (e && e.code) || '';
  const msg = String((e && e.message) || '');
  if (/premium|P1|P2|license|licence/i.test(msg) || code === 'Authentication_RequestFromNonPremiumTenantOrB2CTenant') return 'licence';
  if (key === 'intune' && (status === 400 || /not applicable|not.*licensed/i.test(msg))) return 'licence';
  if (key === 'secureScore' && status === 404) return 'none';
  if (status === 403 || code === 'Authorization_RequestDenied' || /forbidden|access is denied|denied/i.test(msg)) return 'permission';
  return 'error';
}

function friendlyError(e) {
  if (e && e.code === 'NOT_RECORDED') return 'Added to TenantHop after this report was made: run the report again to include it.';
  const status = e && e.status;
  const code = (e && e.code) || '';
  const msg = String((e && e.message) || '');
  if (/premium|P1|P2|license|licence/i.test(msg) || code === 'Authentication_RequestFromNonPremiumTenantOrB2CTenant') {
    return 'Needs a Microsoft Entra ID P1 or P2 licence in this tenant.';
  }
  if (status === 403 || code === 'Authorization_RequestDenied' || /forbidden|access is denied|denied/i.test(msg)) {
    return 'The signed-in account is not allowed to read this.';
  }
  if (status === 0) return 'Could not reach Microsoft.';
  if (/not.*(found|licensed|enabled)|no.*subscription|intune/i.test(msg) && status === 400) return 'Not set up in this tenant.';
  return msg ? `Microsoft replied: ${msg.slice(0, 160)}` : `Microsoft replied with an error (${status || 'unknown'}).`;
}

/**
 * @param {{graph, exchange}} clients  exchange may be null (no Exchange sign-in)
 * @param {{onProgress?, now?, exchangeError?}} opts
 */

module.exports = { DAY, GRAPH_METHODS, MAX_GROUP_COUNTS, MAX_MAILBOX_STATS, NOT_MFA, REG_METHODS, STALE_DAYS, asList, errorKind, friendlyError, plainText, toBytes, toMs, uniq };
