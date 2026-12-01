'use strict';
// The other Microsoft admin centres, opened from the toolbar's "Admin centres" menu.
// They open as an extra tab in the same tenant session, so you're already signed in.

function sharePointAdminUrl(domain) {
  // contoso.onmicrosoft.com -> https://contoso-admin.sharepoint.com
  const m = /^([a-z0-9-]+)\.onmicrosoft\.com$/i.exec(String(domain || '').trim());
  return m ? `https://${m[1].toLowerCase()}-admin.sharepoint.com/` : 'https://admin.microsoft.com/sharepoint';
}

function portalLinks(domain) {
  return [
    { label: 'Microsoft 365 admin centre', url: 'https://admin.microsoft.com/' },
    { label: 'Exchange admin centre', url: 'https://admin.exchange.microsoft.com/' },
    { label: 'Entra admin centre (users, groups, sign-ins)', url: 'https://entra.microsoft.com/' },
    { label: 'Intune admin centre (devices)', url: 'https://intune.microsoft.com/' },
    { label: 'Defender (security)', url: 'https://security.microsoft.com/' },
    { label: 'Purview (compliance)', url: 'https://purview.microsoft.com/' },
    { label: 'Teams admin centre', url: 'https://admin.teams.microsoft.com/' },
    { label: 'SharePoint admin centre', url: sharePointAdminUrl(domain) },
    { label: 'Azure portal', url: 'https://portal.azure.com/' },
  ];
}

module.exports = { portalLinks, sharePointAdminUrl };
