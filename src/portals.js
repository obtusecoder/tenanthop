'use strict';
// The Microsoft admin centres, and My Account. Used by the "Admin centres" menu, the tenant
// details panel, right-click menus and the Ctrl+K palette. They open in the
// tenant's own session, so you're already signed in.

function sharePointAdminUrl(domain) {
  // contoso.onmicrosoft.com -> https://contoso-admin.sharepoint.com
  const m = /^([a-z0-9-]+)\.onmicrosoft\.com$/i.exec(String(domain || '').trim());
  return m ? `https://${m[1].toLowerCase()}-admin.sharepoint.com/` : 'https://admin.microsoft.com/sharepoint';
}

// key: stable id; short: name used in buttons and the palette; words: what you can type in the palette
function portalLinks(domain) {
  return [
    { key: 'm365', short: 'Microsoft 365', label: 'Microsoft 365 admin centre', words: ['m365', 'admin', 'office'], url: 'https://admin.microsoft.com/' },
    { key: 'exchange', short: 'Exchange', label: 'Exchange admin centre', words: ['exchange', 'exo', 'mail', 'mailbox'], url: 'https://admin.exchange.microsoft.com/' },
    { key: 'entra', short: 'Entra', label: 'Entra admin centre (users, groups, sign-ins)', words: ['entra', 'aad', 'azure ad', 'users'], url: 'https://entra.microsoft.com/' },
    { key: 'intune', short: 'Intune', label: 'Intune admin centre (devices)', words: ['intune', 'endpoint', 'devices', 'mdm'], url: 'https://intune.microsoft.com/' },
    { key: 'defender', short: 'Defender', label: 'Defender (security)', words: ['defender', 'security'], url: 'https://security.microsoft.com/' },
    { key: 'purview', short: 'Purview', label: 'Purview (compliance)', words: ['purview', 'compliance'], url: 'https://purview.microsoft.com/' },
    { key: 'teams', short: 'Teams', label: 'Teams admin centre', words: ['teams'], url: 'https://admin.teams.microsoft.com/' },
    { key: 'sharepoint', short: 'SharePoint', label: 'SharePoint admin centre', words: ['sharepoint', 'spo', 'onedrive'], url: sharePointAdminUrl(domain) },
    { key: 'azure', short: 'Azure', label: 'Azure portal', words: ['azure', 'portal'], url: 'https://portal.azure.com/' },
    // Not an admin centre: the signed-in account's own page, to change its MFA (security info) or password.
    { key: 'myaccount', short: 'My Account', label: "My Account (this account's own MFA and password)", words: ['my account', 'myaccount', 'account', '2fa', 'mfa', 'security info', 'authenticator'], url: 'https://myaccount.microsoft.com/' },
  ];
}

// Pages deeper inside an admin centre that the mail check sends you to. Not in the menus.
const PAGES = [
  { key: 'dkim', short: 'DKIM settings', label: 'Defender: email authentication settings, DKIM', url: 'https://security.microsoft.com/authentication?viewid=DKIM' },
  { key: 'domains', short: 'Domains', label: 'Microsoft 365 admin centre: Settings, Domains', url: 'https://admin.microsoft.com/#/Domains' },
];

function portalByKey(key, domain) {
  return portalLinks(domain).find((p) => p.key === key) || PAGES.find((p) => p.key === key) || null;
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Where a person found in a report opens: their Entra user page, or for mailboxes and
// contacts the Exchange list (its address is copied, ready to paste into the search box).
function userPageFor({ kind, id }) {
  const k = String(kind || '').toLowerCase();
  if (k === 'contact') return { url: 'https://admin.exchange.microsoft.com/#/contacts', copy: true, where: 'Exchange contacts' };
  if (/mailbox/.test(k)) return { url: 'https://admin.exchange.microsoft.com/#/mailboxes', copy: true, where: 'Exchange mailboxes' };
  if (GUID.test(String(id || ''))) return { url: `https://entra.microsoft.com/#view/Microsoft_AAD_UsersAndTenants/UserProfileMenuBlade/~/overview/userId/${String(id).toLowerCase()}`, copy: false, where: 'Entra' };
  return { url: 'https://entra.microsoft.com/#view/Microsoft_AAD_UsersAndTenants/UserManagementMenuBlade/~/AllUsers', copy: true, where: 'Entra users' };
}

module.exports = { PAGES, portalLinks, portalByKey, sharePointAdminUrl, userPageFor };

