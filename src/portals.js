'use strict';
// The Microsoft admin centres. Used by the "Admin centres" menu, the tenant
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
  ];
}

function portalByKey(key, domain) {
  return portalLinks(domain).find((p) => p.key === key) || null;
}

module.exports = { portalLinks, portalByKey, sharePointAdminUrl };
