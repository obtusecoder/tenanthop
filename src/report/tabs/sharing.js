'use strict';
// The Sharing tab: SharePoint and OneDrive sharing settings, read from Microsoft Graph, with the
// ones worth changing marked. Teams settings can only be read with Teams PowerShell, so the tab
// links to the TenantHop job that shows them.

const { esc, facts, note, tag } = require('../html');

const LEVELS = {
  externalUserAndGuestSharing: ['Anyone, with links that need no sign-in', 'warn', 'Anyone with an "Anyone" link can open the file without signing in, and links can be passed on. Most companies only need sharing with guests who sign in.'],
  externalUserSharingOnly: ['New and existing guests (they sign in)', 'ok', ''],
  existingExternalUserSharingOnly: ['Existing guests only', 'ok', ''],
  disabled: ['Only people in the organisation', 'ok', ''],
};
const fixLink = (task, values, label) => `<a class="fixlink" href="fix?task=${encodeURIComponent(task)}&amp;v=${encodeURIComponent(JSON.stringify(values))}">${esc(label)}</a>`;
const yesNo = (v, goodWhen, why = '') => (v == null ? '<span class="dim">Unknown</span>' : `${v ? 'Yes' : 'No'}${v !== goodWhen ? ` ${tag('Worth changing', 'warn')}${why ? `<span class="sub">${esc(why)}</span>` : ''}` : ''}`);

// What's worth changing, for the Overview's list of things to check.
function sharingIssues(d) {
  const s = d.sharing;
  if (!s) return [];
  const out = [];
  if (s.sharing === 'externalUserAndGuestSharing') out.push('SharePoint and OneDrive allow "Anyone" links, which open without signing in.');
  if (s.legacyAuth) out.push('SharePoint accepts old sign-in methods that skip MFA.');
  return out;
}

function sharingTab(d) {
  const s = d.sharing;
  const teams = `<section><h2>Teams</h2><p class="lead">Who outside the organisation can chat, call and join meetings can only be read with Teams PowerShell, so it isn't in the report. These TenantHop jobs show and change it:</p>
    <p>${fixLink('org-teamscheck', {}, 'Check Teams sharing…')}${fixLink('org-teamsexternal', { state: 'on', consumer: 'off' }, 'Chat with other organisations…')}${fixLink('org-teamsanon', { state: 'off' }, 'Join meetings without signing in…')}</p>
    <p class="lead small">Check Teams sharing changes nothing. The other two open filled in with the safer choice, for you to check before they run.</p></section>`;
  if (!s) return `<section><h2>SharePoint and OneDrive</h2>${note(d, 'sharing') || '<p class="lead">This report was made before TenantHop read sharing settings. Run the report again to include them.</p>'}</section>${teams}`;
  const [label, level, why] = LEVELS[s.sharing] || [s.sharing || 'Unknown', '', ''];
  const domains = s.domainMode === 'allowList' ? `Only ${s.allowedDomains.map(esc).join(', ')}` : s.domainMode === 'blockList' ? `Any except ${s.blockedDomains.map(esc).join(', ')}` : 'Any';
  return `<section><h2>SharePoint and OneDrive</h2>
    <p class="lead small">The organisation's limits. Each site and OneDrive can be set tighter, but not looser.</p>
    ${facts([
      ['Files can be shared with', `${esc(label)}${level === 'warn' ? ` ${tag('Worth changing', 'warn')} ${fixLink('org-spsharing', { state: 'ExternalUserSharingOnly' }, 'Change…')}<span class="sub">${esc(why)}</span>` : ''}`],
      ['Outside domains allowed', domains],
      ['Guests can share on what was shared with them', yesNo(s.reshare, false, "Guests can pass on access to people you've never invited.")],
      ['Guests must sign in with the address they were invited at', yesNo(s.matchInvited, true, 'Without it, an invite sent to one address can be accepted by a different account.')],
      ['Old sign-in methods accepted', yesNo(s.legacyAuth, false, 'Old apps that only send a password can open files without MFA.')],
      ['Sync app works on any computer', s.unmanagedSync == null ? '<span class="dim">Unknown</span>' : s.unmanagedSync ? 'Yes' : 'No, only on the company\'s own'],
      ['Signs out of idle browsers', s.idleSignOut == null ? '<span class="dim">Unknown</span>' : s.idleSignOut ? 'Yes' : 'No'],
      ['Users can create sites', s.siteCreation == null ? '<span class="dim">Unknown</span>' : s.siteCreation ? 'Yes' : 'No'],
    ])}${s.reshare || s.matchInvited === false || s.legacyAuth ? `<p>${fixLink('org-spguests', { reshare: !!s.reshare, match: s.matchInvited === false, legacy: !!s.legacyAuth }, 'Fix the ones worth changing…')}</p>` : ''}</section>${teams}`;
}

module.exports = { sharingTab, sharingIssues };
