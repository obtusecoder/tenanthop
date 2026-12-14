'use strict';
// Microsoft 365 PowerShell for one tenant: the jobs in the PowerShell menu (settings that can
// only be changed from the command line) and a window to type commands into yourself.
//
// TenantHop writes the script and opens it in a PowerShell window. For Exchange and Graph it
// hands the window a short-lived sign-in (see connectLines); other services sign in in
// Microsoft's own window with the admin account filled in. No password is ever put in the
// script. Jobs that change something show the commands and ask before running them.

const { NAMES } = require('./report/skus');

// A PowerShell single-quoted string. Curly quotes count as quotes in PowerShell too.
function q(s) {
  return `'${String(s ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/['‘’‚‛]/g, (c) => c + c)}'`;
}

const SERVICES = {
  exchange: { name: 'Exchange Online', module: 'ExchangeOnlineManagement' },
  graph: { name: 'Microsoft Graph (Entra)', module: 'Microsoft.Graph.Authentication', install: 'Microsoft.Graph' },
  teams: { name: 'Teams', module: 'MicrosoftTeams' },
  compliance: { name: 'Security & Compliance (Purview)', module: 'ExchangeOnlineManagement' },
  sharepoint: { name: 'SharePoint Online', module: 'Microsoft.Online.SharePoint.PowerShell' },
};

const ACCESS = [
  ['AvailabilityOnly', 'Free/busy only'],
  ['LimitedDetails', 'Free/busy, subject and location'],
  ['Reviewer', 'Read everything (Reviewer)'],
  ['Author', 'Read and create, change own items (Author)'],
  ['Editor', 'Read, create and change all (Editor)'],
  ['PublishingEditor', 'Editor, plus create folders (Publishing editor)'],
  ['Owner', 'Everything (Owner)'],
];

const ON_OFF = [
  ['on', 'Turn on'],
  ['off', 'Turn off'],
];

// Inputs: mailbox / user (text), choice (one of options). help appears under the field.
const mailbox = (label = 'Mailbox', help = 'Email address or name') => ({ name: 'mailbox', kind: 'text', label, help, placeholder: 'reception@contoso.com' });
const user = (label = 'Person', help = 'Email address of the person getting access') => ({ name: 'user', kind: 'text', label, help, placeholder: 'sam@contoso.com' });
const onoff = (label = 'Change') => ({ name: 'state', kind: 'choice', label, options: ON_OFF });
const check = (name, label, on = true) => ({ name, kind: 'check', label, default: on });

// The calendar folder's identity, whatever language the mailbox is in ("Calendar", "Kalender"...).
const CAL_ID = `$mbx = (Get-Mailbox -Identity $Mailbox).PrimarySmtpAddress
$cal = Get-MailboxFolderStatistics -Identity $mbx -FolderScope Calendar | Where-Object { $_.FolderType -eq 'Calendar' } | Select-Object -First 1
$calId = "$($mbx):$($cal.FolderPath -replace '/', '\\')"`;

/**
 * The jobs in the menu. run(v) gives the PowerShell lines; v holds the inputs, already in
 * $Variables with the same names (so values are never pasted into commands as code).
 * change: asks before running. scopes: Microsoft Graph permissions it needs.
 */
const TASKS = [
  // ---- calendars
  {
    id: 'cal-show',
    group: 'Calendars',
    service: 'exchange',
    title: 'Show who can see a calendar',
    help: 'Lists everyone with access to a mailbox calendar and what they can do.',
    inputs: [mailbox()],
    run: () => `${CAL_ID}
Get-MailboxFolderPermission -Identity $calId | Format-Table User, AccessRights, SharingPermissionFlags -AutoSize`,
  },
  {
    id: 'cal-grant',
    group: 'Calendars',
    service: 'exchange',
    change: true,
    title: 'Give someone access to a calendar',
    help: 'Adds or changes one person\'s access to a mailbox calendar. Type Default as the person to change what everyone in the organisation sees.',
    inputs: [mailbox('Calendar of'), user('Person', 'Email address, or Default for everyone in the organisation'), { name: 'access', kind: 'choice', label: 'Access', options: ACCESS }],
    run: () => `${CAL_ID}
$has = Get-MailboxFolderPermission -Identity $calId -User $User -ErrorAction SilentlyContinue
if ($has) { Set-MailboxFolderPermission -Identity $calId -User $User -AccessRights $Access }
else { Add-MailboxFolderPermission -Identity $calId -User $User -AccessRights $Access }
Get-MailboxFolderPermission -Identity $calId -User $User | Format-Table User, AccessRights -AutoSize`,
  },
  {
    id: 'cal-remove',
    group: 'Calendars',
    service: 'exchange',
    change: true,
    title: 'Remove someone\'s access to a calendar',
    help: 'Takes one person\'s access to a mailbox calendar away.',
    inputs: [mailbox('Calendar of'), user('Person', 'Email address of the person to remove')],
    run: () => `${CAL_ID}
Remove-MailboxFolderPermission -Identity $calId -User $User -Confirm:$false
Get-MailboxFolderPermission -Identity $calId | Format-Table User, AccessRights -AutoSize`,
  },
  {
    id: 'room-subject',
    group: 'Calendars',
    service: 'exchange',
    change: true,
    title: 'Meeting room: show meeting subjects',
    help: 'Makes a room calendar show each meeting\'s subject instead of the organiser\'s name, and keeps the meeting text.',
    inputs: [mailbox('Room', 'Email address of the room mailbox')],
    run: () => `Set-CalendarProcessing -Identity $Mailbox -DeleteSubject $false -AddOrganizerToSubject $false -DeleteComments $false
Get-CalendarProcessing -Identity $Mailbox | Format-List DeleteSubject, AddOrganizerToSubject, DeleteComments`,
  },
  {
    id: 'room-external',
    group: 'Calendars',
    service: 'exchange',
    change: true,
    title: 'Meeting room: bookings from outside the organisation',
    help: 'Lets people outside the organisation book a room (on), or stops them (off).',
    inputs: [mailbox('Room', 'Email address of the room mailbox'), onoff('Outside bookings')],
    run: () => `Set-CalendarProcessing -Identity $Mailbox -ProcessExternalMeetingMessages ($State -eq 'on')
Get-CalendarProcessing -Identity $Mailbox | Format-List ProcessExternalMeetingMessages`,
  },

  // ---- mailboxes
  {
    id: 'mbx-perms',
    group: 'Mailboxes',
    service: 'exchange',
    title: 'Show who has access to a mailbox',
    help: 'Full Access, Send As and Send on behalf permissions on a mailbox (not counting the system\'s own).',
    inputs: [mailbox()],
    run: () => `Write-Host 'Full Access:' -ForegroundColor Cyan
Get-MailboxPermission -Identity $Mailbox | Where-Object { -not $_.IsInherited -and $_.User -notlike 'NT AUTHORITY\\*' } | Format-Table User, AccessRights -AutoSize
Write-Host 'Send As:' -ForegroundColor Cyan
Get-RecipientPermission -Identity $Mailbox | Where-Object { $_.Trustee -notlike 'NT AUTHORITY\\*' } | Format-Table Trustee, AccessRights -AutoSize | Out-Host
Write-Host 'Send on behalf:' -ForegroundColor Cyan
$sob = @((Get-Mailbox -Identity $Mailbox).GrantSendOnBehalfTo)
if ($sob.Count) { $sob | ForEach-Object { Write-Host "  $_" } } else { Write-Host '  Nobody.' }`,
  },
  {
    id: 'mbx-noautomap',
    group: 'Mailboxes',
    service: 'exchange',
    change: true,
    title: 'Full Access without adding it to Outlook',
    help: 'Gives Full Access to a mailbox without it appearing in the person\'s Outlook by itself (no automapping). They add it themselves when they need it. If they already have access, it is taken away and given back without automapping.',
    inputs: [mailbox(), user()],
    run: () => `if (Get-MailboxPermission -Identity $Mailbox -User $User -ErrorAction SilentlyContinue | Where-Object { $_.AccessRights -contains 'FullAccess' }) {
  Remove-MailboxPermission -Identity $Mailbox -User $User -AccessRights FullAccess -Confirm:$false
}
Add-MailboxPermission -Identity $Mailbox -User $User -AccessRights FullAccess -AutoMapping $false | Format-Table User, AccessRights -AutoSize`,
  },
  {
    id: 'mbx-sentitems',
    group: 'Mailboxes',
    service: 'exchange',
    change: true,
    title: 'Shared mailbox: keep sent items in it',
    help: 'When someone sends as or on behalf of a shared mailbox, a copy goes in the shared mailbox\'s Sent Items too (on), or only in their own (off).',
    inputs: [mailbox('Shared mailbox'), onoff('Copy of sent items')],
    run: () => `Set-Mailbox -Identity $Mailbox -MessageCopyForSentAsEnabled ($State -eq 'on') -MessageCopyForSendOnBehalfEnabled ($State -eq 'on')
Get-Mailbox -Identity $Mailbox | Format-List MessageCopyForSentAsEnabled, MessageCopyForSendOnBehalfEnabled`,
  },
  {
    id: 'mbx-archive',
    group: 'Mailboxes',
    service: 'exchange',
    change: true,
    title: 'Turn on auto-expanding archive',
    help: 'Lets a mailbox\'s archive grow past 100 GB. Its archive must be turned on, and the licence must include it (e.g. Exchange Online Plan 2 or the Archiving add-on). This can\'t be undone.',
    inputs: [mailbox()],
    run: () => `Enable-Mailbox -Identity $Mailbox -AutoExpandingArchive
Get-Mailbox -Identity $Mailbox | Format-List ArchiveStatus, AutoExpandingArchiveEnabled`,
  },
  {
    id: 'mbx-smtpauth',
    group: 'Mailboxes',
    service: 'exchange',
    change: true,
    title: 'SMTP AUTH for one mailbox (scanners, apps)',
    help: 'Lets one mailbox send with SMTP AUTH, for a scanner or an old app, even when it\'s off for the organisation (on), or stops it (off). Microsoft is separately turning off sign-in with just a password (Basic auth) for SMTP AUTH from the end of December 2026, and will remove it later; devices that only send with a password need moving to OAuth or an SMTP relay connector.',
    inputs: [mailbox(), onoff('SMTP AUTH')],
    run: () => `Set-CASMailbox -Identity $Mailbox -SmtpClientAuthenticationDisabled ($State -ne 'on')
Get-CASMailbox -Identity $Mailbox | Format-List SmtpClientAuthenticationDisabled`,
  },

  // ---- whole organisation
  {
    id: 'org-settings',
    group: 'Organisation',
    service: 'exchange',
    title: 'Show organisation mail settings',
    help: 'SMTP AUTH, Focused Inbox, Direct Send, plus addressing, mailbox auditing, the audit log and whether organisation customisation is turned on.',
    inputs: [],
    run: () => `Get-OrganizationConfig | Format-List IsDehydrated, FocusedInboxOn, RejectDirectSend, DisablePlusAddressInRecipients, AuditDisabled
Get-TransportConfig | Format-List SmtpClientAuthenticationDisabled
Get-AdminAuditLogConfig | Format-List UnifiedAuditLogIngestionEnabled`,
  },
  {
    id: 'org-customise',
    group: 'Organisation',
    service: 'exchange',
    change: true,
    title: 'Turn on organisation customisation',
    help: 'Some settings can\'t be changed until this is on (for example audit and some policies). It only needs doing once per tenant and can\'t be undone.',
    inputs: [],
    run: () => `if ((Get-OrganizationConfig).IsDehydrated) { Enable-OrganizationCustomization; Write-Host 'Turned on.' -ForegroundColor Green }
else { Write-Host 'It is already on.' -ForegroundColor Green }`,
  },
  {
    id: 'org-smtpauth',
    group: 'Organisation',
    service: 'exchange',
    change: true,
    title: 'SMTP AUTH for the whole organisation',
    help: 'Turns SMTP AUTH on or off for every mailbox that doesn\'t have its own setting. Microsoft recommends off; turn it on for single mailboxes instead. This setting is separate from Microsoft turning off password-only (Basic auth) SMTP AUTH from the end of December 2026.',
    inputs: [onoff('SMTP AUTH')],
    run: () => `Set-TransportConfig -SmtpClientAuthenticationDisabled ($State -ne 'on')
Get-TransportConfig | Format-List SmtpClientAuthenticationDisabled`,
  },
  {
    id: 'org-focused',
    group: 'Organisation',
    service: 'exchange',
    change: true,
    title: 'Focused Inbox for everyone',
    help: 'Turns Focused Inbox on or off for the whole organisation. People can still change it for themselves in Outlook.',
    inputs: [onoff('Focused Inbox')],
    run: () => `Set-OrganizationConfig -FocusedInboxOn ($State -eq 'on')
Get-OrganizationConfig | Format-List FocusedInboxOn`,
  },
  {
    id: 'org-directsend',
    group: 'Organisation',
    service: 'exchange',
    change: true,
    title: 'Reject Direct Send',
    help: 'Rejects mail sent to your mailboxes from your own domains by devices or services that don\'t sign in (Direct Send), which spoofers use. Mail that comes in through a connector (an SMTP relay) still works. Check scanners and apps first: ones that send without signing in or a connector will stop working.',
    inputs: [onoff('Reject Direct Send')],
    run: () => `Set-OrganizationConfig -RejectDirectSend ($State -eq 'on')
Get-OrganizationConfig | Format-List RejectDirectSend`,
  },
  {
    id: 'org-audit',
    group: 'Organisation',
    service: 'exchange',
    change: true,
    title: 'Turn on the audit log',
    help: 'Turns on the unified audit log (who did what, searchable in Purview). It is on by default in most tenants; this turns it on where it isn\'t. If it says organisation customisation is needed, run that job first.',
    inputs: [],
    run: () => `Set-AdminAuditLogConfig -UnifiedAuditLogIngestionEnabled $true
Get-AdminAuditLogConfig | Format-List UnifiedAuditLogIngestionEnabled`,
  },
  {
    id: 'org-mbxaudit',
    group: 'Organisation',
    service: 'exchange',
    change: true,
    title: 'Turn on mailbox auditing',
    help: 'Records who opened, sent from or deleted mail in each mailbox. It is on by default; this turns it back on if it was switched off for the organisation.',
    inputs: [],
    run: () => `Set-OrganizationConfig -AuditDisabled $false
Get-OrganizationConfig | Format-List AuditDisabled`,
  },
  {
    id: 'org-secdefaults',
    group: 'Organisation',
    service: 'graph',
    scopes: ['Policy.ReadWrite.SecurityDefaults', 'Policy.Read.All'],
    change: true,
    title: 'Security defaults (MFA for everyone)',
    help: "Microsoft's free baseline: everyone registers MFA, admins always use it, and old sign-in methods are blocked. Turn it on for tenants without Conditional Access policies. It can't be on at the same time as Conditional Access. Only turn it off once Conditional Access policies require MFA instead, or nothing will.",
    inputs: [onoff('Security defaults')],
    run: () => `$ca = @(Get-MgIdentityConditionalAccessPolicy -All | Where-Object { $_.State -eq 'enabled' })
if ($State -eq 'on' -and $ca.Count) { throw ("This tenant has " + $ca.Count + " Conditional Access polic(ies) on, so security defaults can't be turned on. MFA is up to those policies. Nothing was changed.") }
Update-MgPolicyIdentitySecurityDefaultEnforcementPolicy -IsEnabled:($State -eq 'on')
Get-MgPolicyIdentitySecurityDefaultEnforcementPolicy | Format-List DisplayName, IsEnabled`,
  },
  {
    id: 'org-calegacy',
    group: 'Organisation',
    service: 'graph',
    scopes: ['Policy.ReadWrite.ConditionalAccess', 'Policy.Read.All', 'Application.Read.All', 'User.Read.All'],
    change: true,
    title: 'Block old sign-in methods (Conditional Access)',
    help: 'Creates a Conditional Access policy that blocks old apps that only send a password (IMAP, POP, old Outlook, SMTP AUTH and similar). Start with report only: it logs what it would block without blocking it, so you can check sign-in logs first. Needs Entra ID P1 (Business Premium has it). Microsoft also recommends leaving out an emergency (break-glass) admin account: add it under Exclude in Entra afterwards.',
    inputs: [
      { name: 'state', kind: 'choice', label: 'Create it', options: [['report', 'Report only (logs, blocks nothing)'], ['on', 'On (blocks)']] },
      check('exclude', "Leave out the account you're signing in with, so you can't lock yourself out"),
    ],
    run: () => `$name = 'Block legacy authentication (TenantHop)'
if (Get-MgIdentityConditionalAccessPolicy -All | Where-Object { $_.DisplayName -eq $name }) { throw "There is already a policy called $name. Change it in Entra, Protection, Conditional Access. Nothing was created." }
$users = @{ IncludeUsers = @('All') }
if ($Exclude -eq 'yes') {
  $acc = (Get-MgContext).Account
  $me = $null
  if ($acc) { $me = Get-MgUser -UserId $acc -ErrorAction SilentlyContinue }
  if (-not $me) { throw "Couldn't find the account you signed in with ($acc) in this tenant (a partner account isn't a user here), so it can't be left out. Nothing was created." }
  $users.ExcludeUsers = @($me.Id); Write-Host ("  Leaving out " + $me.UserPrincipalName)
}
New-MgIdentityConditionalAccessPolicy -BodyParameter @{
  DisplayName = $name
  State = $(if ($State -eq 'on') { 'enabled' } else { 'enabledForReportingButNotEnforced' })
  Conditions = @{ Users = $users; Applications = @{ IncludeApplications = @('All') }; ClientAppTypes = @('exchangeActiveSync', 'other') }
  GrantControls = @{ Operator = 'OR'; BuiltInControls = @('block') }
} | Format-List DisplayName, State`,
  },
  {
    id: 'org-appconsent',
    group: 'Organisation',
    service: 'graph',
    scopes: ['Policy.ReadWrite.Authorization'],
    change: true,
    title: 'Stop users approving apps',
    help: 'Stops users giving outside apps access to their mail and files (a common way in after a phishing email). Admins approve apps instead, or allow low-risk apps from verified publishers only.',
    inputs: [{ name: 'state', kind: 'choice', label: 'Users can approve', options: [['none', 'No apps (an admin approves)'], ['low', 'Only low-risk apps from verified publishers'], ['recommended', 'Microsoft\'s recommended setting (Microsoft keeps it up to date)'], ['all', 'Any app (Microsoft\'s old default, not recommended)']] }],
    run: () => `# Only the user consent setting changes; other entries (such as owners' consent for their own apps and Teams) are kept.
$keep = @((Get-MgPolicyAuthorizationPolicy).DefaultUserRolePermissions.PermissionGrantPoliciesAssigned | Where-Object { $_ -notlike 'ManagePermissionGrantsForSelf.*' })
$p = switch ($State) { 'none' { @() } 'low' { @('ManagePermissionGrantsForSelf.microsoft-user-default-low') } 'recommended' { @('ManagePermissionGrantsForSelf.microsoft-user-default-recommended') } default { @('ManagePermissionGrantsForSelf.microsoft-user-default-legacy') } }
Update-MgPolicyAuthorizationPolicy -BodyParameter @{ DefaultUserRolePermissions = @{ PermissionGrantPoliciesAssigned = @($keep) + @($p) } }
(Get-MgPolicyAuthorizationPolicy).DefaultUserRolePermissions | Format-List PermissionGrantPoliciesAssigned`,
  },
  {
    id: 'org-guestinvites',
    group: 'Organisation',
    service: 'graph',
    scopes: ['Policy.ReadWrite.Authorization'],
    change: true,
    title: 'Who can invite guests',
    help: 'Who can add people from outside the organisation as guests (to Teams, SharePoint and so on).',
    inputs: [
      {
        name: 'state',
        kind: 'choice',
        label: 'Can invite guests',
        options: [
          ['adminsAndGuestInviters', 'Admins and the Guest Inviter role only'],
          ['adminsGuestInvitersAndAllMembers', 'Admins and all members'],
          ['everyone', 'Everyone, guests too'],
          ['none', 'Nobody'],
        ],
      },
    ],
    run: () => `Update-MgPolicyAuthorizationPolicy -BodyParameter @{ AllowInvitesFrom = $State }
Get-MgPolicyAuthorizationPolicy | Format-List AllowInvitesFrom`,
  },
  {
    id: 'org-spsharing',
    group: 'Organisation',
    service: 'sharepoint',
    change: true,
    title: 'SharePoint and OneDrive sharing',
    help: "Who files can be shared with outside the organisation. “Anyone” links work without signing in, so anyone with the link can open the file. OneDrive and individual sites can't be more open than this, so lowering it lowers them too.",
    inputs: [
      {
        name: 'state',
        kind: 'choice',
        label: 'Sharing',
        options: [
          ['ExternalUserSharingOnly', 'New and existing guests (sign in needed)'],
          ['ExistingExternalUserSharingOnly', 'Existing guests only'],
          ['Disabled', 'Only people in the organisation'],
          ['ExternalUserAndGuestSharing', 'Anyone, with links that need no sign-in'],
        ],
      },
    ],
    run: () => `Write-Host 'Now:'
Get-SPOTenant | Format-List SharingCapability, OneDriveSharingCapability | Out-Host
Set-SPOTenant -SharingCapability $State
Get-SPOTenant | Format-List SharingCapability, OneDriveSharingCapability`,
  },
  {
    id: 'org-spguests',
    group: 'Organisation',
    service: 'sharepoint',
    change: true,
    title: 'SharePoint and OneDrive: guest and old sign-in safety',
    help: "Three settings that close common gaps. Stopping guests resharing means only your people decide who gets access. Making guests sign in with the address they were invited at stops an invite being accepted by a different account. Blocking old sign-in methods stops old apps opening files with just a password, skipping MFA.",
    inputs: [check('reshare', 'Stop guests sharing on what was shared with them'), check('match', 'Guests must sign in with the address they were invited at'), check('legacy', 'Block old sign-in methods')],
    run: () => `Write-Host 'Now:'
Get-SPOTenant | Format-List PreventExternalUsersFromResharing, RequireAcceptingAccountMatchInvitedAccount, LegacyAuthProtocolsEnabled | Out-Host
if ($Reshare -eq 'yes') { Set-SPOTenant -PreventExternalUsersFromResharing $true }
if ($Match -eq 'yes') { Set-SPOTenant -RequireAcceptingAccountMatchInvitedAccount $true }
if ($Legacy -eq 'yes') { Set-SPOTenant -LegacyAuthProtocolsEnabled $false }
Get-SPOTenant | Format-List PreventExternalUsersFromResharing, RequireAcceptingAccountMatchInvitedAccount, LegacyAuthProtocolsEnabled`,
  },
  {
    id: 'org-teamscheck',
    group: 'Organisation',
    service: 'teams',
    title: 'Teams: who outside the organisation can chat and join meetings',
    help: 'Shows, without changing anything: whether people in other organisations and personal Teams accounts can chat with your users, whether guests are allowed, and whether people can join meetings without signing in.',
    inputs: [],
    run: () => `$f = Get-CsTenantFederationConfiguration
$c = Get-CsTeamsClientConfiguration -Identity Global
$m = Get-CsTeamsMeetingPolicy -Identity Global
$yn = { param($v) if ($v) { 'Yes' } else { 'No' } }
Write-Host ''
Write-Host 'Chat and calls with other organisations'
Write-Host ('  Allowed:                      ' + (& $yn $f.AllowFederatedUsers))
if ($f.AllowFederatedUsers) {
  $allowed = @($f.AllowedDomains.AllowedDomain | ForEach-Object { $_.Domain })
  Write-Host ('  Which:                        ' + $(if ($allowed.Count) { 'only ' + ($allowed -join ', ') } else { 'any organisation' + $(if (@($f.BlockedDomains).Count) { ', except ' + (@($f.BlockedDomains | ForEach-Object { $_.Domain }) -join ', ') } else { '' }) }))
}
Write-Host ('  Personal Teams accounts:      ' + (& $yn $f.AllowTeamsConsumer) + $(if ($f.AllowTeamsConsumer) { ', and they can start chats: ' + (& $yn $f.AllowTeamsConsumerInbound) } else { '' }))
Write-Host ''
Write-Host 'Guests'
Write-Host ('  Guests can use Teams:         ' + (& $yn $c.AllowGuestUser))
Write-Host ''
Write-Host 'Meetings (the Global policy, which most users have)'
Write-Host ('  Join without signing in:      ' + (& $yn $m.AllowAnonymousUsersToJoinMeeting))
Write-Host ('  Who skips the lobby:          ' + $m.AutoAdmittedUsers)`,
  },
  {
    id: 'org-teamsexternal',
    group: 'Organisation',
    service: 'teams',
    change: true,
    title: 'Teams: chat with other organisations',
    help: 'Whether your users can chat and call with people in other organisations, and with personal (free) Teams accounts. Personal accounts are a common way phishing messages arrive in Teams.',
    inputs: [
      { name: 'state', kind: 'choice', label: 'Other organisations', options: [['on', 'Allowed'], ['off', 'Not allowed']] },
      { name: 'consumer', kind: 'choice', label: 'Personal Teams accounts', options: [['off', 'Not allowed'], ['on', 'Allowed']] },
    ],
    run: () => `Write-Host 'Now:'
Get-CsTenantFederationConfiguration | Format-List AllowFederatedUsers, AllowTeamsConsumer, AllowTeamsConsumerInbound | Out-Host
Set-CsTenantFederationConfiguration -AllowFederatedUsers ($State -eq 'on') -AllowTeamsConsumer ($Consumer -eq 'on')
Get-CsTenantFederationConfiguration | Format-List AllowFederatedUsers, AllowTeamsConsumer, AllowTeamsConsumerInbound`,
  },
  {
    id: 'org-teamsanon',
    group: 'Organisation',
    service: 'teams',
    change: true,
    title: 'Teams: join meetings without signing in',
    help: "Whether people can join your users' meetings without signing in to Teams (the Global meeting policy). Turning it off stops strangers joining with a meeting link; visitors then need a Microsoft or Teams account.",
    inputs: [onoff('Join without signing in')],
    run: () => `Write-Host 'Now:'
Get-CsTeamsMeetingPolicy -Identity Global | Format-List AllowAnonymousUsersToJoinMeeting | Out-Host
Set-CsTeamsMeetingPolicy -Identity Global -AllowAnonymousUsersToJoinMeeting ($State -eq 'on')
Get-CsTeamsMeetingPolicy -Identity Global | Format-List AllowAnonymousUsersToJoinMeeting`,
  },

  // ---- users (Microsoft Graph)
  {
    id: 'user-pwexpiry',
    group: 'Users',
    service: 'graph',
    scopes: ['User.ReadWrite.All'],
    change: true,
    title: 'Password never expires for a user',
    help: 'Stops one user\'s password expiring (on), or puts them back on the organisation\'s policy (off). Useful for service accounts.',
    inputs: [mailbox('User', 'Their sign-in name, e.g. scanner@contoso.com'), onoff('Never expires')],
    run: () => `$flags = @("$((Get-MgUser -UserId $Mailbox -Property PasswordPolicies).PasswordPolicies)" -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ -and $_ -ne 'None' -and $_ -ne 'DisablePasswordExpiration' })
if ($State -eq 'on') { $flags += 'DisablePasswordExpiration' }
Update-MgUser -UserId $Mailbox -PasswordPolicies $(if ($flags.Count) { $flags -join ', ' } else { 'None' })
Get-MgUser -UserId $Mailbox -Property UserPrincipalName, PasswordPolicies | Format-List UserPrincipalName, PasswordPolicies`,
  },
  {
    id: 'user-stale',
    group: 'Users',
    service: 'graph',
    scopes: ['User.Read.All', 'AuditLog.Read.All'],
    title: "Show users who haven't signed in",
    help: 'Enabled accounts that have not signed in for a while, with their licences: leavers nobody closed down, and licences that could be freed. Sign-ins by apps in the background (Outlook on a phone, Teams) count too. Needs Entra ID P1 for sign-in times.',
    inputs: [{ name: 'days', kind: 'choice', label: 'Not signed in for', options: [['90', '90 days'], ['60', '60 days'], ['180', '180 days'], ['365', 'A year']] }],
    run: () => `$since = (Get-Date).AddDays(-[int]$Days)
# The latest of any sign-in, including apps signing in in the background (Outlook on a phone, Teams).
function Get-THLastSignIn($u) { @($u.SignInActivity.LastSignInDateTime, $u.SignInActivity.LastNonInteractiveSignInDateTime, $u.SignInActivity.LastSuccessfulSignInDateTime) | Where-Object { $_ } | Sort-Object -Descending | Select-Object -First 1 }
# Filtered here: Graph can't combine sign-in activity with most filters.
Get-MgUser -All -Property DisplayName, UserPrincipalName, SignInActivity, AssignedLicenses, CreatedDateTime, AccountEnabled, UserType |
  Where-Object { $_.AccountEnabled -and $_.UserType -eq 'Member' -and $_.CreatedDateTime -lt $since -and -not ((Get-THLastSignIn $_) -ge $since) } |
  Sort-Object { Get-THLastSignIn $_ } |
  Format-Table DisplayName, UserPrincipalName, @{ n = 'Last sign-in'; e = { $l = Get-THLastSignIn $_; if ($l) { $l } else { 'Never' } } }, @{ n = 'Licences'; e = { $_.AssignedLicenses.Count } } -AutoSize`,
  },
  {
    id: 'user-staleguests',
    group: 'Users',
    service: 'graph',
    scopes: ['User.ReadWrite.All', 'AuditLog.Read.All'],
    steps: true,
    change: true,
    title: "Remove guests who haven't signed in",
    help: 'Lists guests who have not signed in for a while, then asks before removing each one. Removed guests can be restored for 30 days (Entra, Deleted users). Needs Entra ID P1 for sign-in times.',
    inputs: [{ name: 'days', kind: 'choice', label: 'Not signed in for', options: [['90', '90 days'], ['180', '180 days'], ['365', 'A year']] }],
    run: () => `$since = (Get-Date).AddDays(-[int]$Days)
function Get-THLastSignIn($u) { @($u.SignInActivity.LastSignInDateTime, $u.SignInActivity.LastNonInteractiveSignInDateTime, $u.SignInActivity.LastSuccessfulSignInDateTime) | Where-Object { $_ } | Sort-Object -Descending | Select-Object -First 1 }
$global:THStale = @(Get-MgUser -All -Property Id, DisplayName, Mail, UserPrincipalName, SignInActivity, CreatedDateTime, UserType |
  Where-Object { $_.UserType -eq 'Guest' -and $_.CreatedDateTime -lt $since -and -not ((Get-THLastSignIn $_) -ge $since) })
Write-Host ("  " + $global:THStale.Count + " guest(s) not signed in for " + $Days + " days.")
$global:THStale | Format-Table DisplayName, Mail, @{ n = 'Last sign-in'; e = { $l = Get-THLastSignIn $_; if ($l) { $l } else { 'Never' } } } -AutoSize | Out-Host
if ($global:THStale.Count -and (Read-Host 'Remove them, asking about each one? (Y/N)') -match '^[Yy]') {
  foreach ($g in $global:THStale) {
    $global:THGuest = $g
    Invoke-THStep ("Remove " + $g.DisplayName + " (" + $g.Mail + ")") { Remove-MgUser -UserId $global:THGuest.Id } -Change
  }
}
Show-THSummary ("Stale guests, " + $TenantName + ", " + (Get-Date -Format 'd MMM yyyy'))`,
  },
  {
    id: 'user-pwexpiry-list',
    group: 'Users',
    service: 'graph',
    scopes: ['User.Read.All'],
    title: 'Show users whose password never expires',
    help: 'Lists the users set so their password never expires.',
    inputs: [],
    run: () => `Get-MgUser -All -Property UserPrincipalName, DisplayName, PasswordPolicies | Where-Object { $_.PasswordPolicies -match 'DisablePasswordExpiration' } | Format-Table DisplayName, UserPrincipalName -AutoSize`,
  },
  {
    id: 'user-pwreset',
    group: 'Users',
    service: 'graph',
    scopes: ['User.ReadWrite.All', 'Directory.AccessAsUser.All'],
    steps: true,
    title: 'Reset a password',
    help: 'Sets a strong temporary password, shows it and copies it so you can send it to them. You need a role that can reset this user\'s password (e.g. Helpdesk or User Administrator).',
    inputs: [mailbox('User', 'Their sign-in name'), check('mustChange', 'They must change it when they next sign in', true), check('revoke', 'Sign them out everywhere too', false)],
    run: () => `$global:THPw = New-THPassword
Invoke-THStep "Set a new temporary password" {
  Update-MgUser -UserId $Mailbox -PasswordProfile @{ Password = $global:THPw; ForceChangePasswordNextSignIn = ($MustChange -eq 'yes') }
  Set-Clipboard -Value $global:THPw
  Write-Host "  New password (copied): $($global:THPw)" -ForegroundColor Yellow
} -Change
if ($Revoke -eq 'yes') { Invoke-THStep "Sign them out everywhere" { Revoke-MgUserSignInSession -UserId $Mailbox | Out-Null } -Change }`,
  },
  {
    id: 'user-hacked',
    group: 'Users',
    needs: ['graph'], // runs once Graph is connected; Exchange steps fail on their own if it isn't
    services: ['graph', 'exchange'],
    scopes: ['User.ReadWrite.All', 'Directory.AccessAsUser.All', 'Directory.Read.All', 'AuditLog.Read.All', 'UserAuthenticationMethod.Read.All'],
    steps: true,
    title: 'Hacked account: lock it down and check it',
    help: 'For an account someone else got into. First stops them (block sign-in, sign out everywhere, new password), then shows what they may have set up: inbox rules that forward or delete mail, mailbox forwarding, recent sign-ins and sign-in methods. Each change is asked about on its own.',
    inputs: [
      mailbox('User', 'Their sign-in name'),
      check('block', 'Block sign-in', true),
      check('revoke', 'Sign them out everywhere', true),
      check('reset', 'Set a new temporary password', true),
    ],
    run: () => `$u = Get-MgUser -UserId $Mailbox -Property Id, DisplayName, UserPrincipalName, AccountEnabled
Write-Host ("  " + $u.DisplayName + " (" + $u.UserPrincipalName + ")")
if ($Block -eq 'yes') { Invoke-THStep "Block sign-in" { Update-MgUser -UserId $Mailbox -AccountEnabled:$false } -Change }
if ($Revoke -eq 'yes') { Invoke-THStep "Sign them out everywhere" { Revoke-MgUserSignInSession -UserId $Mailbox | Out-Null } -Change }
if ($Reset -eq 'yes') {
  $global:THPw = New-THPassword
  Invoke-THStep "Set a new temporary password" {
    Update-MgUser -UserId $Mailbox -PasswordProfile @{ Password = $global:THPw; ForceChangePasswordNextSignIn = $true }
    Set-Clipboard -Value $global:THPw
    Write-Host "  New password (copied): $($global:THPw)" -ForegroundColor Yellow
  } -Change
}
Invoke-THStep "Inbox rules that forward, redirect, delete or hide mail" {
  $rules = @(Get-InboxRule -Mailbox $Mailbox -IncludeHidden -ErrorAction SilentlyContinue)
  if (-not $rules) { $rules = @(Get-InboxRule -Mailbox $Mailbox) }
  $global:THSus = @($rules | Where-Object { $_.ForwardTo -or $_.ForwardAsAttachmentTo -or $_.RedirectTo -or $_.DeleteMessage -or $_.MarkAsRead -or ("$($_.MoveToFolder)" -match 'RSS|Archive|Deleted|Junk|Conversation History') })
  if ($global:THSus.Count) {
    Write-Host "  Worth a look:" -ForegroundColor Yellow
    $global:THSus | Format-Table Name, Enabled, ForwardTo, RedirectTo, DeleteMessage, MoveToFolder -Wrap | Out-Host
  } else { Write-Host "  None found." -ForegroundColor Green }
  Write-Host ("  " + $rules.Count + " inbox rule(s) in all.")
}
if ($global:THSus.Count) {
  Invoke-THStep "Turn those rules off (they are kept, so you can look at them later)" {
    $global:THSus | ForEach-Object { Disable-InboxRule -Identity $_.Identity -Confirm:$false }
  } -Change
}
Invoke-THStep "Mailbox forwarding" {
  $global:THMbx = Get-Mailbox -Identity $Mailbox
  if ($global:THMbx.ForwardingSmtpAddress -or $global:THMbx.ForwardingAddress) {
    Write-Host ("  Forwards to: " + $global:THMbx.ForwardingSmtpAddress + $global:THMbx.ForwardingAddress) -ForegroundColor Yellow
  } else { Write-Host "  Not forwarded." -ForegroundColor Green }
}
if ($global:THMbx -and ($global:THMbx.ForwardingSmtpAddress -or $global:THMbx.ForwardingAddress)) {
  Invoke-THStep "Stop the forwarding" { Set-Mailbox -Identity $Mailbox -ForwardingSmtpAddress $null -ForwardingAddress $null -DeliverToMailboxAndForward $false } -Change
}
Invoke-THStep "Recent sign-ins (needs Entra ID P1 or P2)" {
  Get-MgAuditLogSignIn -Filter "userId eq '$($u.Id)'" -Top 25 |
    Select-Object @{ n = 'When'; e = { $_.CreatedDateTime } }, @{ n = 'App'; e = { $_.AppDisplayName } }, @{ n = 'IP address'; e = { $_.IpAddress } },
      @{ n = 'Where'; e = { "$($_.Location.City), $($_.Location.CountryOrRegion)" } }, @{ n = 'Result'; e = { if ($_.Status.ErrorCode -eq 0) { 'OK' } else { $_.Status.FailureReason } } } |
    Format-Table -AutoSize | Out-Host
}
Invoke-THStep "Sign-in methods (look for any they don't recognise)" {
  Get-MgUserAuthenticationMethod -UserId $Mailbox |
    Select-Object @{ n = 'Method'; e = { ($_.AdditionalProperties['@odata.type'] -replace '#microsoft.graph.', '') -replace 'AuthenticationMethod$', '' } },
      @{ n = 'Detail'; e = { $_.AdditionalProperties['displayName'] + $_.AdditionalProperties['phoneNumber'] + $_.AdditionalProperties['emailAddress'] } } |
    Format-Table -AutoSize | Out-Host
  Write-Host "  To remove one: Entra admin centre, Users, this user, Authentication methods." -ForegroundColor DarkGray
}
Show-THSummary ("Hacked account: " + $u.DisplayName + " (" + $u.UserPrincipalName + "), " + $TenantName + ", " + (Get-Date -Format 'd MMM yyyy HH:mm'))`,
  },
  {
    id: 'user-leaver',
    group: 'Users',
    needs: ['graph'], // runs once Graph is connected; Exchange steps fail on their own if it isn't
    services: ['graph', 'exchange'],
    scopes: ['User.ReadWrite.All', 'Directory.AccessAsUser.All', 'GroupMember.ReadWrite.All'],
    steps: true,
    title: 'Leaver: close down an account',
    help: 'For someone who has left. Their mailbox becomes a shared mailbox (so it keeps its mail without a licence), and whoever you name gets access to it. Untick anything you don\'t want. Each change is asked about on its own, and a summary is copied for the ticket.',
    inputs: [
      mailbox('Leaver', 'Their sign-in name'),
      { name: 'manager', kind: 'text', optional: true, label: 'Give their mailbox to', help: 'Email address of who should see their mail (optional). It appears in their Outlook.', placeholder: 'manager@contoso.com' },
      { name: 'ooo', kind: 'textarea', optional: true, label: 'Out-of-office reply', help: 'Optional. Sent to everyone who emails them.', placeholder: 'Sam has left Contoso. Please contact info@contoso.com.' },
      check('block', 'Block sign-in', true),
      check('reset', 'Set a random password nobody knows', true),
      check('revoke', 'Sign them out everywhere', true),
      check('shared', 'Convert the mailbox to shared', true),
      check('hide', 'Hide them from the address book', true),
      check('groups', 'Remove them from groups', true),
      check('licences', 'Remove their licences (after converting to shared; it warns if the mailbox isn\'t shared)', true),
    ],
    run: () => `$u = Get-MgUser -UserId $Mailbox -Property Id, DisplayName, UserPrincipalName, OnPremisesSyncEnabled
Write-Host ("  " + $u.DisplayName + " (" + $u.UserPrincipalName + ")")
if ($u.OnPremisesSyncEnabled) { Write-Host "  This account is synced from the on-site Active Directory: block it and hide it there too, or the next sync undoes it." -ForegroundColor Yellow }
if ($Block -eq 'yes') { Invoke-THStep "Block sign-in" { Update-MgUser -UserId $u.Id -AccountEnabled:$false } -Change }
if ($Reset -eq 'yes') { Invoke-THStep "Set a random password nobody knows" { Update-MgUser -UserId $u.Id -PasswordProfile @{ Password = (New-THPassword) + (New-THPassword); ForceChangePasswordNextSignIn = $false } } -Change }
if ($Revoke -eq 'yes') { Invoke-THStep "Sign them out everywhere" { Revoke-MgUserSignInSession -UserId $u.Id | Out-Null } -Change }
if ($Shared -eq 'yes') {
  Invoke-THStep "Mailbox size" {
    $st = Get-MailboxStatistics -Identity $Mailbox
    Write-Host ("  " + $st.TotalItemSize + ", " + $st.ItemCount + " items")
    $bytes = [double](("$($st.TotalItemSize)" -replace '.*\\(([\\d,]+) bytes\\).*', '$1') -replace ',', '')
    if ($bytes -gt 50GB) { Write-Host "  Over 50 GB: a shared mailbox this big still needs a licence (e.g. Exchange Online Plan 2), so keep one on it." -ForegroundColor Yellow }
    $mb = Get-Mailbox -Identity $Mailbox
    if ($mb.ArchiveStatus -eq 'Active' -or $mb.LitigationHoldEnabled) { Write-Host "  It has an archive or litigation hold: a shared mailbox needs a licence for those (e.g. Exchange Online Plan 2), so keep one on it." -ForegroundColor Yellow }
  }
  Invoke-THStep "Convert the mailbox to shared" { Set-Mailbox -Identity $Mailbox -Type Shared } -Change
}
if ($Ooo) {
  Invoke-THStep "Turn on the out-of-office reply" { Set-MailboxAutoReplyConfiguration -Identity $Mailbox -AutoReplyState Enabled -InternalMessage $Ooo -ExternalMessage $Ooo -ExternalAudience All } -Change
}
if ($Manager) {
  Invoke-THStep "Give $Manager access to the mailbox" { Add-MailboxPermission -Identity $Mailbox -User $Manager -AccessRights FullAccess -AutoMapping $true | Out-Null } -Change
}
if ($Hide -eq 'yes') { Invoke-THStep "Hide them from the address book" { Set-Mailbox -Identity $Mailbox -HiddenFromAddressListsEnabled $true } -Change }
if ($Groups -eq 'yes') {
  $global:THGroups = @(Get-MgUserMemberOf -UserId $u.Id -All | Where-Object { $_.AdditionalProperties['@odata.type'] -eq '#microsoft.graph.group' })
  Write-Host ''
  Write-Host ("Member of " + $global:THGroups.Count + " group(s): " + (($global:THGroups | ForEach-Object { $_.AdditionalProperties['displayName'] }) -join ', '))
  if ($global:THGroups.Count) {
    Invoke-THStep "Remove them from these groups" {
      foreach ($g in $global:THGroups) {
        $p = $g.AdditionalProperties
        $name = $p['displayName']
        try {
          if ($p['groupTypes'] -contains 'DynamicMembership') { Write-Host "  $($name): dynamic group, left alone (it follows its rules)" -ForegroundColor Yellow; continue }
          if ($p['onPremisesSyncEnabled']) { Write-Host "  $($name): synced from the on-site Active Directory, remove them there" -ForegroundColor Yellow; continue }
          if ($p['mailEnabled'] -and -not ($p['groupTypes'] -contains 'Unified')) { Remove-DistributionGroupMember -Identity $p['mail'] -Member $u.UserPrincipalName -BypassSecurityGroupManagerCheck -Confirm:$false }
          else { Remove-MgGroupMemberByRef -GroupId $g.Id -DirectoryObjectId $u.Id }
          Write-Host "  $($name): removed"
        } catch { Write-Host "  $($name): $($_.Exception.Message)" -ForegroundColor Red }
      }
    } -Change
  }
}
if ($Licences -eq 'yes') {
  # Only licences given to them directly; ones from a group go when they leave the group.
  $states = @((Get-MgUser -UserId $u.Id -Property LicenseAssignmentStates).LicenseAssignmentStates)
  $global:THSkus = @($states | Where-Object { -not $_.AssignedByGroup } | ForEach-Object { $_.SkuId } | Select-Object -Unique)
  $names = @{}; Get-MgUserLicenseDetail -UserId $u.Id | ForEach-Object { $names["$($_.SkuId)"] = $_.SkuPartNumber }
  Write-Host ''
  if (@($states | Where-Object { $_.AssignedByGroup }).Count) { Write-Host 'Some licences come from a group: they are removed when they leave that group.' -ForegroundColor DarkGray }
  if ($global:THSkus.Count) {
    $mb = $null
    try { $mb = Get-Mailbox -Identity $Mailbox -ErrorAction Stop } catch { }
    if (-not $mb) { Write-Host "Couldn't check their mailbox. If it isn't a shared mailbox, removing the licence deletes the mailbox after 30 days." -ForegroundColor Yellow }
    elseif ($mb.RecipientTypeDetails -ne 'SharedMailbox') { Write-Host "Their mailbox is NOT a shared mailbox. Removing the licence deletes the mailbox and its mail after 30 days. Say N unless that's what you want." -ForegroundColor Red }
    Invoke-THStep "Remove their licences ($(($global:THSkus | ForEach-Object { $names["$_"] }) -join ', '))" { Set-MgUserLicense -UserId $u.Id -AddLicenses @() -RemoveLicenses $global:THSkus | Out-Null } -Change
  } else { Write-Host 'No licences to remove.' }
}
Show-THSummary ("Leaver: " + $u.DisplayName + " (" + $u.UserPrincipalName + "), " + $TenantName + ", " + (Get-Date -Format 'd MMM yyyy HH:mm'))`,
  },
  {
    id: 'user-starter',
    group: 'Users',
    needs: ['graph'], // runs once Graph is connected; Exchange steps fail on their own if it isn't
    servicesFor: (v) => (v.groups || v.mailboxes ? ['graph', 'exchange'] : ['graph']),
    scopes: ['User.ReadWrite.All', 'GroupMember.ReadWrite.All', 'Group.Read.All', 'Organization.Read.All'],
    steps: true,
    title: 'New starter: create an account',
    help: 'Creates the user with a temporary password, lets you pick a licence from the ones the tenant has spare, adds them to groups and gives them shared mailboxes. A summary with their sign-in name and temporary password is copied, to send on.',
    inputs: [
      { name: 'first', kind: 'text', label: 'First name', placeholder: 'Sam' },
      { name: 'last', kind: 'text', label: 'Last name', placeholder: 'Smith' },
      { name: 'username', kind: 'text', optional: true, label: 'Username', help: 'The part before the @. Leave empty for first.last.', placeholder: 'sam.smith', pattern: '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$', patternHelp: 'A username can only have letters, numbers, dots, dashes and underscores.' },
      { name: 'domain', kind: 'text', label: 'Domain', prefill: 'domain', placeholder: 'contoso.com', pattern: '^[A-Za-z0-9.-]+\\.[A-Za-z]{2,}$', patternHelp: 'Check the domain, e.g. contoso.com.' },
      { name: 'title', kind: 'text', optional: true, label: 'Job title' },
      { name: 'department', kind: 'text', optional: true, label: 'Department' },
      { name: 'country', kind: 'choice', label: 'Where they work (for licences)', options: [['GB', 'United Kingdom'], ['IE', 'Ireland'], ['US', 'United States'], ['CA', 'Canada'], ['AU', 'Australia'], ['NZ', 'New Zealand'], ['DE', 'Germany'], ['FR', 'France'], ['ES', 'Spain'], ['NL', 'Netherlands'], ['IN', 'India'], ['ZA', 'South Africa']] },
      { name: 'groups', kind: 'text', optional: true, label: 'Groups', help: 'Names, separated by commas (optional)', placeholder: 'All Staff, Sales' },
      { name: 'mailboxes', kind: 'text', optional: true, label: 'Shared mailboxes', help: 'Addresses, separated by commas (optional). They get Full Access and Send As.', placeholder: 'info@contoso.com' },
      check('licence', 'Choose a licence for them', true),
    ],
    run: () => `if (-not $Username) { $Username = (($First + '.' + $Last) -replace '[^A-Za-z0-9._-]', '').ToLower().Trim('.') }
if (-not $Username) { throw "Couldn't make a username from the name. Type one in the Username box." }
$Upn = "$Username@$Domain"
$global:THPw = New-THPassword
if (Get-MgUser -Filter "userPrincipalName eq '$($Upn -replace "'", "''")'" -ErrorAction SilentlyContinue) { throw "$Upn already exists." }
Invoke-THStep "Create $First $Last ($Upn)" {
  $p = @{ DisplayName = "$First $Last"; GivenName = $First; Surname = $Last; UserPrincipalName = $Upn; MailNickname = $Username; AccountEnabled = $true; UsageLocation = $Country
    PasswordProfile = @{ Password = $global:THPw; ForceChangePasswordNextSignIn = $true } }
  if ($Title) { $p.JobTitle = $Title }
  if ($Department) { $p.Department = $Department }
  $global:THNew = New-MgUser @p
  Write-Host "  Created. Temporary password: $($global:THPw)" -ForegroundColor Yellow
} -Change
if (-not $global:THNew) { Show-THSummary "New starter $Upn was not created."; return }
if ($Licence -eq 'yes') {
  $skus = @(Get-MgSubscribedSku | Where-Object { $_.CapabilityStatus -eq 'Enabled' -and ($_.PrepaidUnits.Enabled - $_.ConsumedUnits) -gt 0 -and $_.AppliesTo -eq 'User' })
  Write-Host ''
  if (-not $skus.Count) { Write-Host 'No licences are spare. Buy one, then assign it in the admin centre.' -ForegroundColor Yellow }
  else {
    Write-Host 'Spare licences:' -ForegroundColor Cyan
    for ($i = 0; $i -lt $skus.Count; $i++) { Write-Host ("  " + ($i + 1) + ". " + (Get-THSkuName $skus[$i].SkuPartNumber) + " (" + ($skus[$i].PrepaidUnits.Enabled - $skus[$i].ConsumedUnits) + " spare)") }
    $n = Read-Host 'Number of the licence to give them (Enter for none)'
    if ($n -match '^\\d+$' -and [int]$n -ge 1 -and [int]$n -le $skus.Count) {
      $global:THSku = $skus[[int]$n - 1]
      Invoke-THStep ("Give them " + (Get-THSkuName $global:THSku.SkuPartNumber)) { Set-MgUserLicense -UserId $global:THNew.Id -AddLicenses @(@{ SkuId = $global:THSku.SkuId }) -RemoveLicenses @() | Out-Null }
      $global:THSummary += ("Licence: " + (Get-THSkuName $global:THSku.SkuPartNumber))
    }
  }
}
# Microsoft 365 and security groups straight away; distribution lists need their mailbox first.
$global:THLists = @()
foreach ($name in @($Groups -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ })) {
  $safe = $name -replace "'", "''"
  $g = @(Get-MgGroup -Filter "displayName eq '$safe'")
  if ($g.Count -ne 1) { Write-Host ''; Write-Host ("Group " + $name + ": found " + $g.Count + " groups called that, so it was left out.") -ForegroundColor Red; $global:THSummary += "Didn't work: group $name (found $($g.Count))"; continue }
  if ($g[0].MailEnabled -and -not ($g[0].GroupTypes -contains 'Unified')) { $global:THLists += $g[0]; continue }
  $global:THGroup = $g[0]
  Invoke-THStep "Add them to $name" { New-MgGroupMember -GroupId $global:THGroup.Id -DirectoryObjectId $global:THNew.Id } -Change
}
$boxes = @($Mailboxes -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ })
if ($boxes.Count -or $global:THLists.Count) {
  Write-Host ''
  Write-Host 'Waiting for their mailbox (Microsoft makes it a few minutes after the licence)...'
  $ready = $false
  for ($t = 0; $t -lt 20 -and -not $ready; $t++) { if (Get-Mailbox -Identity $Upn -ErrorAction SilentlyContinue) { $ready = $true } else { Start-Sleep -Seconds 30 } }
  if (-not $ready) { Write-Host "Their mailbox isn't there yet (does the licence include Exchange?). Add the distribution lists and shared mailboxes later." -ForegroundColor Yellow; $global:THSummary += "Not done yet (no mailbox): distribution lists and shared mailboxes" }
  else {
    foreach ($l in $global:THLists) {
      $global:THList = $l
      Invoke-THStep "Add them to $($l.DisplayName)" { Add-DistributionGroupMember -Identity $global:THList.Mail -Member $Upn -BypassSecurityGroupManagerCheck } -Change
    }
    foreach ($box in $boxes) {
      Invoke-THStep "Full Access and Send As on $box" {
        Add-MailboxPermission -Identity $box -User $Upn -AccessRights FullAccess -AutoMapping $true | Out-Null
        Add-RecipientPermission -Identity $box -Trustee $Upn -AccessRights SendAs -Confirm:$false | Out-Null
      } -Change
    }
  }
}
Show-THSummary ("New starter: $First $Last" + "\`r\`nSign in at https://www.office.com as $Upn" + "\`r\`nTemporary password: $($global:THPw) (they choose their own when they first sign in)")`,
  },

  // ---- mail
  {
    id: 'mail-trace',
    group: 'Mail',
    service: 'exchange',
    title: 'Message trace: did an email arrive?',
    help: 'Searches the last few days of mail by sender and/or recipient and shows whether each message was delivered, junked, quarantined or failed. Fill in at least one address.',
    inputs: [
      { name: 'sender', kind: 'text', optional: true, label: 'From', placeholder: 'someone@supplier.com' },
      { name: 'recipient', kind: 'text', optional: true, label: 'To', placeholder: 'sam@contoso.com' },
      { name: 'days', kind: 'choice', label: 'Look back', options: [['1', '1 day'], ['2', '2 days'], ['4', '4 days'], ['7', '7 days'], ['10', '10 days']] },
    ],
    check: (v) => (!v.sender && !v.recipient ? 'Fill in From, To or both.' : ''),
    run: () => `$p = @{ StartDate = (Get-Date).AddDays(-[int]$Days); EndDate = (Get-Date) }
if ($Sender) { $p.SenderAddress = $Sender }
if ($Recipient) { $p.RecipientAddress = $Recipient }
if (Get-Command Get-MessageTraceV2 -ErrorAction SilentlyContinue) { $r = @(Get-MessageTraceV2 @p -ResultSize 1000) } else { $r = @(Get-MessageTrace @p -PageSize 1000) }
Write-Host ("  " + $r.Count + " message(s)") -ForegroundColor Cyan
$r | Sort-Object Received -Descending | Format-Table @{ n = 'Received'; e = { $_.Received.ToLocalTime() } }, SenderAddress, RecipientAddress, Status, Subject -AutoSize -Wrap | Out-Host
if ($r.Count -and (Get-Command Out-GridView -ErrorAction SilentlyContinue)) {
  if ((Read-Host 'Open them in a window you can sort and filter? (Y/N)') -match '^[Yy]') { $r | Select-Object Received, SenderAddress, RecipientAddress, Status, Subject, MessageTraceId | Out-GridView -Title 'Message trace' }
}
Write-Host "Why one wasn't delivered: Get-MessageTraceDetailV2 -MessageTraceId <id> -RecipientAddress <address>" -ForegroundColor DarkGray`,
  },
  {
    id: 'mbx-rules',
    group: 'Mail',
    service: 'exchange',
    title: 'Show inbox rules and forwarding',
    help: 'Every inbox rule on a mailbox and whether the mailbox forwards mail. Rules that forward, redirect or delete are the usual sign of a hacked account.',
    inputs: [mailbox()],
    run: () => `Get-InboxRule -Mailbox $Mailbox | Format-Table Name, Enabled, Priority, ForwardTo, RedirectTo, DeleteMessage, MoveToFolder -Wrap | Out-Host
Get-Mailbox -Identity $Mailbox | Format-List ForwardingSmtpAddress, ForwardingAddress, DeliverToMailboxAndForward`,
  },
  {
    id: 'mbx-hold',
    group: 'Mail',
    service: 'exchange',
    change: true,
    title: 'Litigation hold',
    help: 'Keeps everything in a mailbox, even what the user deletes (on). Needs Exchange Online Plan 2, the Archiving add-on or an E3/E5 licence. Turning it off lets what it kept be cleared out by the normal clean-up.',
    inputs: [mailbox(), onoff('Litigation hold')],
    run: () => `Set-Mailbox -Identity $Mailbox -LitigationHoldEnabled ($State -eq 'on')
Get-Mailbox -Identity $Mailbox | Format-List LitigationHoldEnabled, LitigationHoldDate`,
  },
  {
    id: 'dl-members',
    group: 'Mail',
    service: 'exchange',
    title: 'Export a group\'s members',
    help: 'Lists the members of a distribution list or Microsoft 365 group and saves them as a spreadsheet (CSV) in your Downloads folder.',
    inputs: [{ name: 'group', kind: 'text', label: 'Group', help: 'Its email address or name', placeholder: 'sales@contoso.com' }],
    run: () => `$g = Get-Recipient -Identity $Group
if ($g.RecipientTypeDetails -eq 'GroupMailbox') { $m = @(Get-UnifiedGroupLinks -Identity $Group -LinkType Members -ResultSize Unlimited) }
else { $m = @(Get-DistributionGroupMember -Identity $Group -ResultSize Unlimited) }
$rows = $m | Select-Object @{ n = 'Name'; e = { $_.DisplayName } }, PrimarySmtpAddress, RecipientTypeDetails
$rows | Format-Table -AutoSize | Out-Host
$dl = $null
try { $dl = (New-Object -ComObject Shell.Application).NameSpace('shell:Downloads').Self.Path } catch { }
if (-not $dl) { $dl = Join-Path ([Environment]::GetFolderPath('UserProfile')) 'Downloads' }
$file = Join-Path $dl (($g.DisplayName -replace '[\\\\/:*?"<>|]', '_') + ' members.csv')
$rows | Export-Csv -Path $file -NoTypeInformation -Encoding UTF8
Write-Host ("  " + $rows.Count + " member(s), saved to " + $file) -ForegroundColor Green`,
  },
  {
    id: 'org-calsharing',
    group: 'Calendars',
    service: 'exchange',
    change: true,
    title: 'What everyone sees in each other\'s calendars',
    help: 'Sets what everyone in the organisation can see in every user\'s calendar (the "Default" permission). Free/busy only is Microsoft\'s setting; subject and location is common for small offices. Runs through every user mailbox, so it can take a while.',
    inputs: [{ name: 'access', kind: 'choice', label: 'Everyone can see', options: [['AvailabilityOnly', 'Free/busy only'], ['LimitedDetails', 'Free/busy, subject and location'], ['Reviewer', 'Everything (read only)']] }],
    run: () => `$list = @(Get-Mailbox -RecipientTypeDetails UserMailbox -ResultSize Unlimited)
$i = 0
foreach ($m in $list) {
  $i++
  Write-Progress -Activity 'Calendars' -Status $m.PrimarySmtpAddress -PercentComplete ($i * 100 / $list.Count)
  try {
    $cal = Get-MailboxFolderStatistics -Identity $m.PrimarySmtpAddress -FolderScope Calendar | Where-Object { $_.FolderType -eq 'Calendar' } | Select-Object -First 1
    Set-MailboxFolderPermission -Identity ("$($m.PrimarySmtpAddress):" + ($cal.FolderPath -replace '/', '\\')) -User Default -AccessRights $Access -WarningAction SilentlyContinue
  } catch { Write-Host "  $($m.PrimarySmtpAddress): $($_.Exception.Message)" -ForegroundColor Red }
}
Write-Progress -Activity 'Calendars' -Completed
Write-Host ("  " + $list.Count + " calendar(s) set.")`,
  },
];

const DEFAULT_GRAPH_SCOPES = ['User.Read.All', 'Group.Read.All', 'Directory.Read.All'];

function taskById(id) {
  return TASKS.find((t) => t.id === id) || null;
}

const bad = (detail) => Object.assign(new Error('PS_BAD_INPUT'), { detail });

/**
 * Checks what came from the window. Returns the clean values, or throws PS_BAD_INPUT.
 *   text: one line, up to 320 characters (optional: may be empty; pattern: must match)
 *   textarea: a message, up to 2,000 characters, kept as HTML lines (for out-of-office)
 *   choice: only its listed values;  check: 'yes' or 'no'
 */
function cleanValues(task, values = {}) {
  const out = {};
  for (const input of task.inputs) {
    const raw = values[input.name];
    if (input.kind === 'choice') {
      const ok = input.options.map(([v]) => v);
      if (!ok.includes(raw)) throw bad(`Choose ${input.label.toLowerCase()}.`);
      out[input.name] = raw;
    } else if (input.kind === 'check') {
      out[input.name] = raw === true || raw === 'yes' || raw === 'on' ? 'yes' : 'no';
    } else if (input.kind === 'textarea') {
      const v = String(raw ?? '').trim();
      if (!v && !input.optional) throw bad(`Fill in ${input.label.toLowerCase()}.`);
      if (v.length > 2000) throw bad(`${input.label} is too long.`);
      out[input.name] = v
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/\r?\n/g, '<br>');
    } else {
      const v = String(raw ?? '').replace(/[\r\n\t]+/g, ' ').trim();
      if (!v && !input.optional) throw bad(`Fill in ${input.label.toLowerCase()}.`);
      if (v.length > 320) throw bad(`${input.label} is too long.`);
      if (v && input.pattern && !new RegExp(input.pattern).test(v)) throw bad(input.patternHelp || `Check ${input.label.toLowerCase()}.`);
      out[input.name] = v;
    }
  }
  if (task.check) {
    const why = task.check(out);
    if (why) throw bad(why);
  }
  return out;
}

// The services a job connects to (some depend on what was filled in).
function servicesOf(task, v = {}) {
  if (task.servicesFor) return task.servicesFor(v);
  return task.services || [task.service];
}

// $Mailbox, $User... from the inputs: the job's commands use these, never the raw text.
const varName = (name) => name.charAt(0).toUpperCase() + name.slice(1);

/**
 * How to reach the tenant.
 *   upn: the admin account; tenant: tenant ID or domain for Graph and Teams (may be '');
 *   org: the domain for -DelegatedOrganization when signing in with a partner (MSP) account;
 *   spoAdmin: SharePoint admin address, if known.
 */
// Signing in: when TenantHop has signed in already (in its own isolated window, like a tenant
// tab), it hands over short-lived access keys in environment variables named <env>_EXO and
// <env>_GRAPH, read once and removed. Otherwise PowerShell signs in itself, with Windows'
// account broker (WAM) turned off so it can't reuse an account from another tenant.
function connectLines(service, c, scopes) {
  const deleg = c.partner && c.org ? ` -DelegatedOrganization ${q(c.org)}` : '';
  const env = c.env || '';
  switch (service) {
    case 'exchange':
      return `${
        env
          ? `if ($env:${env}_EXO -and -not (Test-THToken $env:${env}_EXO)) { Remove-Item Env:\\${env}_EXO; Write-Host "TenantHop's sign-in has run out, so sign in when Microsoft asks." -ForegroundColor Yellow }
if ($env:${env}_EXO -and (Get-Command Connect-ExchangeOnline).Parameters.ContainsKey('AccessToken')) {
  $THt = $env:${env}_EXO; Remove-Item Env:\\${env}_EXO
  Connect-ExchangeOnline -AccessToken $THt -Organization ${q(c.initial || c.org)} -UserPrincipalName ${q(c.upn)} -ShowBanner:$false
  $THt = $null
} else {
Remove-Item Env:\\${env}_EXO -ErrorAction SilentlyContinue
`
          : ''
      }$THp = @{ UserPrincipalName = ${q(c.upn)}; ShowBanner = $false }
if ((Get-Command Connect-ExchangeOnline).Parameters.ContainsKey('DisableWAM')) { $THp.DisableWAM = $true }
Connect-ExchangeOnline @THp${deleg}${env ? '\n}' : ''}`;
    case 'compliance':
      return `$THp = @{ UserPrincipalName = ${q(c.upn)} }
if ((Get-Command Connect-IPPSSession).Parameters.ContainsKey('DisableWAM')) { $THp.DisableWAM = $true }
Connect-IPPSSession @THp${deleg}`;
    case 'graph':
      return `${
        env
          ? `if ($env:${env}_GRAPH -and -not (Test-THToken $env:${env}_GRAPH)) { Remove-Item Env:\\${env}_GRAPH; Write-Host "TenantHop's sign-in has run out, so sign in when Microsoft asks." -ForegroundColor Yellow }
if ($env:${env}_GRAPH) {
  $THt = $env:${env}_GRAPH; Remove-Item Env:\\${env}_GRAPH
  try { Connect-MgGraph -AccessToken (ConvertTo-SecureString $THt -AsPlainText -Force) -NoWelcome -ErrorAction Stop }
  catch [System.Management.Automation.ParameterBindingException] { Connect-MgGraph -AccessToken $THt | Out-Null }
  $THt = $null
} else {
`
          : ''
      }if (Get-Command Set-MgGraphOption -ErrorAction SilentlyContinue) { Set-MgGraphOption -EnableLoginByWAM $false -ErrorAction SilentlyContinue }
Connect-MgGraph ${c.tenant ? `-TenantId ${q(c.tenant)} ` : ''}-Scopes ${scopes.map(q).join(', ')} -ContextScope Process -NoWelcome${env ? '\n}' : ''}`;
    case 'teams':
      return `Connect-MicrosoftTeams ${c.tenant ? `-TenantId ${q(c.tenant)} ` : ''}-AccountId ${q(c.upn)} | Out-Null`;
    case 'sharepoint':
      return `$spo = ${q(c.spoAdmin || '')}
if (-not $spo) { $n = Read-Host "Tenant name (the part before .onmicrosoft.com)"; $spo = "https://$($n.Trim())-admin.sharepoint.com" }
Connect-SPOService -Url $spo`;
    default:
      throw new Error('PS_BAD_INPUT');
  }
}

// After connecting: is it the right organisation? Stops the job when it isn't.
const TENANT_CHECK = `function Test-THToken([string]$T) {
  # True while a sign-in from TenantHop has more than 5 minutes left (read from the token itself).
  try {
    $p = $T.Split('.')[1].Replace('-', '+').Replace('_', '/')
    switch ($p.Length % 4) { 2 { $p += '==' } 3 { $p += '=' } }
    $exp = ([System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($p)) | ConvertFrom-Json).exp
    return [DateTimeOffset]::FromUnixTimeSeconds([long]$exp) -gt [DateTimeOffset]::UtcNow.AddMinutes(5)
  } catch { return $true }
}
function Test-THTenant([string]$Service, [string]$Expect) {
  if (-not $Expect) { return $true }
  $got = $null
  try {
    if ($Service -eq 'exchange' -or $Service -eq 'compliance') { $got = (Get-ConnectionInformation -ErrorAction Stop | Select-Object -Last 1).TenantID }
    elseif ($Service -eq 'graph') { $got = (Get-MgContext).TenantId }
    elseif ($Service -eq 'teams') { $got = (Get-CsTenant -ErrorAction Stop).TenantId }
  } catch { return $true }
  if (-not $got -or "$got" -eq $Expect) { return $true }
  Write-Host "Connected to a different organisation ($got), not this tenant ($Expect). Nothing was changed; signing out of it." -ForegroundColor Red
  Write-THLog 'failed' "Signed in to the wrong organisation ($got), so nothing ran"
  return $false
}`;

const MODULE_HELPER = `function Use-THModule([string]$Name, [string]$Install) {
  if (-not $Install) { $Install = $Name }
  if (-not (Get-Module -ListAvailable -Name $Name)) {
    Write-Host "The $Install PowerShell module isn't installed." -ForegroundColor Yellow
    if ((Read-Host "Install it for your Windows user now? (Y/N)") -notmatch '^[Yy]') { return $false }
    try { Install-Module $Install -Scope CurrentUser -Force -AllowClobber -ErrorAction Stop }
    catch { Write-Host "Couldn't install $($Install): $($_.Exception.Message)" -ForegroundColor Red; return $false }
  }
  try {
    if ($Name -eq 'Microsoft.Online.SharePoint.PowerShell' -and $PSVersionTable.PSEdition -eq 'Core') { Import-Module $Name -UseWindowsPowerShell -WarningAction SilentlyContinue -ErrorAction Stop }
    else { Import-Module $Name -ErrorAction Stop }
    return $true
  } catch { Write-Host "Couldn't load $($Name): $($_.Exception.Message)" -ForegroundColor Red; return $false }
}`;

// For jobs made of several steps: each change is shown and asked about on its own, and
// what happened is collected for a summary at the end.
// What happened, written as the job runs, so TenantHop can show it in Activity afterwards
// (which changes you said yes to, what worked and what didn't). One JSON object per line.
const LOG_HELPER = `function Write-THLog([string]$Kind, [string]$Text) {
  if (-not $global:THLogFile) { return }
  try {
    $line = [ordered]@{ at = (Get-Date).ToUniversalTime().ToString('o'); t = [int]$global:THLogT; kind = $Kind; text = $Text } | ConvertTo-Json -Compress
    [System.IO.File]::AppendAllText($global:THLogFile, $line + [Environment]::NewLine, [System.Text.UTF8Encoding]::new($false))
  } catch { }
}`;

function logStart(logFile) {
  return `$global:THLogFile = ${q(logFile || '')}
$global:THLogT = 0
${LOG_HELPER}`;
}

const STEP_HELPER = `$global:THSummary = @()
function Invoke-THStep([string]$Title, [scriptblock]$Do, [switch]$Change) {
  Write-Host ''
  Write-Host $Title -ForegroundColor Cyan
  if ($Change) {
    Write-Host ('  ' + ($Do.ToString().Trim() -replace "\`r?\`n", "\`n  ")) -ForegroundColor DarkGray
    if ((Read-Host '  Do this? (Y/N)') -notmatch '^[Yy]') { Write-Host '  Skipped.' -ForegroundColor Yellow; $global:THSummary += "Skipped: $Title"; Write-THLog 'skipped' $Title; return }
  }
  try {
    $ErrorActionPreference = 'Stop'
    & $Do
    if ($Change) { Write-Host '  Done.' -ForegroundColor Green; $global:THSummary += "Done: $Title"; Write-THLog 'done' $Title }
  } catch {
    Write-Host "  It didn't work: $($_.Exception.Message)" -ForegroundColor Red
    $global:THSummary += "Didn't work: $Title ($($_.Exception.Message))"
    Write-THLog 'failed' "$Title ($($_.Exception.Message))"
  }
}
function New-THPassword {
  $sets = 'ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnopqrstuvwxyz', '23456789', '!#%+=?@'
  $all = -join $sets
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  do {
    $b = New-Object byte[] 16
    $rng.GetBytes($b)
    $pw = -join ($b | ForEach-Object { $all[$_ % $all.Length] })
  } until (($sets | Where-Object { $pw.IndexOfAny($_.ToCharArray()) -ge 0 }).Count -eq 4)
  $pw
}
function Get-THSkuName([string]$Code) {
  if ($global:THSkuNames.ContainsKey($Code)) { $global:THSkuNames[$Code] } else { $Code -replace '_', ' ' }
}
function Show-THSummary([string]$Heading) {
  $text = (@($Heading) + $global:THSummary) -join "\`r\`n"
  Write-Host ''
  Write-Host 'Summary (copied, to paste into the ticket):' -ForegroundColor Cyan
  Write-Host $text
  try { Set-Clipboard -Value $text } catch { }
}`;

/**
 * The whole script for a window.
 * @param {object} o
 *   tenantName, conn (see connectLines), task (id) and values, or services (manual window)
 */
function buildScript({ tenantName, conn, taskId = '', values = {}, services = [], graphScopes = [], logFile = '' }) {
  const task = taskId ? taskById(taskId) : null;
  if (taskId && !task) throw new Error('PS_BAD_INPUT');
  const v = task ? cleanValues(task, values) : {};
  const list = task ? servicesOf(task, v) : [...new Set(services)].filter((s) => SERVICES[s]);
  if (!list.length) throw Object.assign(new Error('PS_BAD_INPUT'), { detail: 'Choose at least one service to connect to.' });
  const scopes = [...new Set([...(task && task.scopes ? task.scopes : graphScopes.length ? graphScopes : DEFAULT_GRAPH_SCOPES)].map((s) => String(s).trim()).filter((s) => /^[A-Za-z.]{3,80}$/.test(s)))];
  if (list.includes('graph') && !scopes.length) throw Object.assign(new Error('PS_BAD_INPUT'), { detail: 'Give at least one Microsoft Graph permission, e.g. User.Read.All.' });

  const L = [];
  L.push(`$Host.UI.RawUI.WindowTitle = ${q(`TenantHop PowerShell: ${tenantName}${task ? ` - ${task.title}` : ''}`)}`);
  L.push(`Write-Host ${q(`${tenantName}${c2(conn)}`)} -ForegroundColor Cyan`);
  L.push(
    conn.env
      ? `Write-Host ${q(`Signed in by TenantHop as ${conn.upn}. The sign-in lasts about an hour; after that, run the job again from TenantHop.`)} -ForegroundColor DarkGray`
      : `Write-Host 'Sign in with ${q(conn.upn).slice(1, -1)} when Microsoft asks. TenantHop never gives PowerShell the password.' -ForegroundColor DarkGray`
  );
  L.push(MODULE_HELPER);
  L.push(logStart(logFile));
  L.push(TENANT_CHECK);
  L.push(`Write-THLog 'start' ${q(task ? task.title : 'Typed commands')}`);
  L.push('$THConnected = @{}');
  for (const s of list) {
    const svc = SERVICES[s];
    L.push(`Write-Host ''; Write-Host ${q(`Connecting to ${svc.name}...`)}`);
    L.push(`if (Use-THModule ${q(svc.module)} ${q(svc.install || svc.module)}) {
  try {
${indent(connectLines(s, conn, scopes), 4)}
    if (Test-THTenant ${q(s)} ${q(conn.tid || '')}) {
      $THConnected[${q(s)}] = $true
      Write-Host ${q(`Connected to ${svc.name}.`)} -ForegroundColor Green
    } else { ${DISCONNECT_LINE(s)} }
  } catch { Write-Host "${svc.name}: $($_.Exception.Message)" -ForegroundColor Red; Write-THLog 'failed' ("Couldn't connect to ${svc.name}: " + $_.Exception.Message) }
}`);
  }
  L.push(...customiseLines(task, list));
  if (task) L.push(...taskLines(task, v, list, tenantName));
  L.push(`Write-Host ''
Write-Host 'Still connected: type more commands here, or close the window when you are done.' -ForegroundColor DarkGray`);
  return L.join('\n');

  function c2(c) {
    return c.partner && c.org ? ` (through your partner account, as ${c.org})` : c.tenant ? ` (${c.tenant})` : '';
  }
}

// Exchange in some tenants is "dehydrated" (compacted by Microsoft until someone changes it),
// and many settings can't be changed until organisation customisation is turned on. Checked
// after connecting, before anything runs; it asks before turning it on (once per tenant).
const CUSTOMISE_HELPER = `function Confirm-THCustomization([bool]$Changes) {
  try { $oc = Get-OrganizationConfig -ErrorAction Stop } catch { return }
  if (-not $oc.IsDehydrated) { return }
  Write-Host ''
  Write-Host 'Organisation customisation is off in this tenant, so Exchange won''t allow some settings to be changed (Microsoft keeps unchanged tenants compacted).' -ForegroundColor Yellow
  if (-not $Changes) { Write-Host 'This job only looks, so it can carry on without it.' -ForegroundColor DarkGray; return }
  if ((Read-Host 'Turn it on now? It is a one-off for the tenant and cannot be undone. (Y/N)') -notmatch '^[Yy]') { Write-Host 'Left off. Changes that need it will fail.' -ForegroundColor DarkGray; return }
  try {
    Enable-OrganizationCustomization -ErrorAction Stop
    Write-THLog 'done' 'Turned on organisation customisation'
    Write-Host 'Turned on. Microsoft can take a few minutes to apply it: if a change below still fails, wait and run it again.' -ForegroundColor Green
  } catch {
    if ($_.Exception.Message -match 'already') { Write-Host 'It is already on (Microsoft is still applying it). If a change fails, wait a few minutes and run it again.' -ForegroundColor Green }
    else { Write-Host "Couldn't turn it on: $($_.Exception.Message)" -ForegroundColor Red }
  }
}`;

// Run after connecting: checks customisation when Exchange is connected (not for the job that turns it on).
function customiseLines(task, list) {
  if (!list.includes('exchange') || (task && task.id === 'org-customise')) return [];
  const changes = !task || task.change || task.steps;
  return [CUSTOMISE_HELPER, `if ($THConnected['exchange']) { Confirm-THCustomization $${changes ? 'true' : 'false'} }`];
}

// A job can run for several tenants in one window when it needs no names typed in (only
// choices and ticks): settings for the whole organisation, mostly.
const canRunForMany = (task) => !!task && task.inputs.every((i) => i.kind === 'choice' || i.kind === 'check') && !task.servicesFor;

const DISCONNECT_LINE = (s) => DISCONNECT[s] || '';

const DISCONNECT = {
  exchange: 'Disconnect-ExchangeOnline -Confirm:$false -ErrorAction SilentlyContinue',
  compliance: 'Disconnect-ExchangeOnline -Confirm:$false -ErrorAction SilentlyContinue',
  graph: 'Disconnect-MgGraph -ErrorAction SilentlyContinue | Out-Null',
  teams: 'Disconnect-MicrosoftTeams -ErrorAction SilentlyContinue',
  sharepoint: 'Disconnect-SPOService -ErrorAction SilentlyContinue',
};

/**
 * One window that runs a job for several tenants, one after another: sign in to the first,
 * run it (asking before changes, as always), sign out, then the next. You can skip a tenant.
 * @param {{targets: {tenantName, conn}[], taskId, values}} o
 */
function buildBulkScript({ targets, taskId, values = {}, logFile = '' }) {
  const task = taskById(taskId);
  if (!canRunForMany(task) || !Array.isArray(targets) || targets.length < 1 || targets.length > 50) throw new Error('PS_BAD_INPUT');
  const v = cleanValues(task, values);
  const list = servicesOf(task, v);
  const scopes = task.scopes || DEFAULT_GRAPH_SCOPES;
  const L = [];
  L.push(`$Host.UI.RawUI.WindowTitle = ${q(`TenantHop PowerShell: ${task.title} for ${targets.length} tenants`)}`);
  L.push(`Write-Host ${q(`${task.title}, for ${targets.length} tenants: ${targets.map((t) => t.tenantName).join(', ')}`)} -ForegroundColor Cyan`);
  L.push(
    targets.some((t) => t.conn.env)
      ? `Write-Host 'Tenants are done one at a time: signed in to, the job run, then signed out. TenantHop has already signed in to Exchange and Graph for each; if that sign-in has run out by the time a tenant comes up, sign in with the account shown. TenantHop never gives PowerShell the password.' -ForegroundColor DarkGray`
      : `Write-Host 'Tenants are done one at a time: signed in to, the job run, then signed out. Sign in with the account shown for each. TenantHop never gives PowerShell the password.' -ForegroundColor DarkGray`
  );
  L.push(MODULE_HELPER);
  L.push(logStart(logFile));
  L.push(TENANT_CHECK);
  L.push(`$THReady = $true\n${list.map((x) => `if (-not (Use-THModule ${q(SERVICES[x].module)} ${q(SERVICES[x].install || SERVICES[x].module)})) { $THReady = $false }`).join('\n')}`);
  L.push('$THDone = @()');
  L.push('if ($THReady) {');
  targets.forEach((t, n) => {
    L.push(`Write-Host ''
Write-Host ${q(`==== ${n + 1} of ${targets.length}: ${t.tenantName} (${t.conn.env ? 'signed in by TenantHop as' : 'sign in as'} ${t.conn.upn})`)} -ForegroundColor Cyan
$global:THLogT = ${n}
if ((Read-Host 'Go ahead with this tenant? (Y = yes, N = skip it)') -notmatch '^[Yy]') { $THDone += ${q(`Skipped: ${t.tenantName}`)}; Write-THLog 'skipped' 'This tenant' } else {
Write-THLog 'start' ${q(task.title)}
$THConnected = @{}`);
    for (const x of list) {
      L.push(`try {
${indent(connectLines(x, t.conn, scopes), 2)}
  if (Test-THTenant ${q(x)} ${q(t.conn.tid || '')}) { $THConnected[${q(x)}] = $true } else { ${DISCONNECT_LINE(x)} }
} catch { Write-Host "${SERVICES[x].name}: $($_.Exception.Message)" -ForegroundColor Red; Write-THLog 'failed' ("Couldn't connect to ${SERVICES[x].name}: " + $_.Exception.Message) }`);
    }
    L.push(...customiseLines(task, list));
    L.push(...taskLines(task, v, list, t.tenantName, true));
    L.push(`$THDone += ${q(`Went through: ${t.tenantName}`)}`);
    L.push(list.map((x) => DISCONNECT[x]).join('\n'));
    L.push('}');
  });
  L.push('}');
  L.push(`Write-Host ''
Write-Host 'Finished:' -ForegroundColor Cyan
$THDone | ForEach-Object { Write-Host "  $_" }
try { Set-Clipboard -Value (($THDone + '') -join "\`r\`n") } catch { }
Write-Host 'The list above is copied for the ticket. You can close the window.' -ForegroundColor DarkGray`);
  return L.join('\n');
}

// The job itself: its values as variables, then the commands (asked about first if they change something).
function taskLines(task, v, list, tenantName, many = false) {
  const L = [];
  // The inputs become variables, so a value is always data, never code.
  for (const [k, val] of Object.entries(v)) L.push(`$${varName(k)} = ${q(val)}`);
  L.push(`$TenantName = ${q(tenantName)}`);
  if (task.steps) {
    L.push(STEP_HELPER);
    // Licence names, the same as in reports.
    if (task.id === 'user-starter') L.push(`$global:THSkuNames = @{\n${Object.entries(NAMES).map(([k, n]) => `  ${q(k)} = ${q(n)}`).join('\n')}\n}`);
    else L.push('$global:THSkuNames = @{}');
  }
  const body = task.run(v);
  L.push(`$THTask = {
$ErrorActionPreference = 'Stop'
${body}
}`);
  const needs = task.needs || list;
  const missing = needs.map((x) => `-not $THConnected[${q(x)}]`).join(' -or ');
  L.push(`Write-Host ''
if (${missing}) { Write-Host ${q(`Not connected to ${needs.map((x) => SERVICES[x].name).join(' and ')}, so "${task.title}" didn't run.${many ? '' : ' Close this window and try again.'}`)} -ForegroundColor Red; Write-THLog 'failed' ${q(`Not connected, so "${task.title}" didn't run`)} }
else {
Write-Host ${q(task.title)} -ForegroundColor Cyan
${task.inputs
.filter((i) => i.kind !== 'check' && i.kind !== 'textarea' && v[i.name])
.map((i) => `  Write-Host (${q(`  ${i.label}: `)} + $${varName(i.name)})`)
.join('\n')}
${
task.steps
  ? `  try { & $THTask; Write-THLog 'finished' ${q(task.title)} } catch { Write-Host "It stopped: $($_.Exception.Message)" -ForegroundColor Red; Write-THLog 'failed' ("Stopped: " + $_.Exception.Message) }`
  : task.change
  ? `  Write-Host 'It will run:' -ForegroundColor DarkGray
Write-Host $THTask.ToString().Trim() -ForegroundColor DarkGray
if ((Read-Host 'Make this change? (Y/N)') -match '^[Yy]') {
  try { & $THTask; Write-Host 'Done.' -ForegroundColor Green; Write-THLog 'done' ${q(task.title)} } catch { Write-Host "It didn't work: $($_.Exception.Message)" -ForegroundColor Red; Write-THLog 'failed' (${q(`${task.title}: `)} + $_.Exception.Message) }
} else { Write-Host 'Nothing was changed.' -ForegroundColor Yellow; Write-THLog 'skipped' ${q(task.title)} }`
  : `  try { & $THTask; Write-THLog 'looked' ${q(task.title)} } catch { Write-Host "It didn't work: $($_.Exception.Message)" -ForegroundColor Red; Write-THLog 'failed' (${q(`${task.title}: `)} + $_.Exception.Message) }`
}
}`);
  return L;
}

function indent(text, n) {
  const pad = ' '.repeat(n);
  return text
    .split('\n')
    .map((l) => pad + l)
    .join('\n');
}

// For powershell.exe -EncodedCommand: UTF-16LE, base64.
function encode(script) {
  return Buffer.from(script, 'utf16le').toString('base64');
}

// The script as a .ps1 file: a byte order mark (so Windows PowerShell reads names with
// accents properly) and a first line that deletes the file once PowerShell has read it.
function scriptFile(script) {
  return '\uFEFF' + 'Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue\r\n' + script.replace(/\r?\n/g, '\r\n');
}

/**
 * How to open PowerShell in a window of its own on Windows. A program started straight
 * from TenantHop gets no console window, so this asks cmd's "start" to open one (as
 * double-clicking would). cmd is given the file's path rather than the script, which is
 * too long for its command line.
 */
function windowsLaunch(exe, file, title = 'TenantHop PowerShell') {
  for (const p of [exe, file, title]) if (/["%^&|<>\r\n]/.test(p)) throw new Error('PS_BAD_PATH');
  const line = `start "${title}" "${exe}" -NoExit -NoLogo -ExecutionPolicy Bypass -File "${file}"`;
  return { command: 'cmd.exe', args: ['/d', '/s', '/c', `"${line}"`] };
}

// The menu as the window needs it (no code).
function menu() {
  return {
    services: Object.entries(SERVICES).map(([key, s]) => ({ key, name: s.name })),
    defaultScopes: DEFAULT_GRAPH_SCOPES,
    tasks: TASKS.map((t) => ({
      id: t.id,
      group: t.group,
      title: t.title,
      help: t.help,
      inputs: t.inputs,
      change: !!t.change,
      steps: !!t.steps,
      many: canRunForMany(t),
      connects: t.servicesFor
        ? 'Microsoft Graph, and Exchange Online for distribution lists and shared mailboxes'
        : servicesOf(t)
            .map((x) => SERVICES[x].name)
            .join(' and '),
    })),
  };
}

// What a window will connect to, and the Graph permissions it asks for (for signing in first).
function needsOf({ taskId = '', values = {}, services = [], graphScopes = [] } = {}) {
  const task = taskId ? taskById(taskId) : null;
  const list = task ? servicesOf(task, cleanValues(task, values)) : [...new Set(services)].filter((s) => SERVICES[s]);
  const gs = Array.isArray(graphScopes) ? graphScopes : String(graphScopes || '').split(/[\s,;]+/);
  const scopes = [...new Set((task && task.scopes ? task.scopes : gs.filter(Boolean).length ? gs : DEFAULT_GRAPH_SCOPES).map((s) => String(s).trim()).filter((s) => /^[A-Za-z.]{3,80}$/.test(s)))];
  return { services: list, scopes };
}

module.exports = { needsOf, q, buildScript, buildBulkScript, canRunForMany, encode, scriptFile, windowsLaunch, menu, taskById, cleanValues, TASKS, SERVICES };
