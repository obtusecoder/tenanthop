'use strict';
// A small made-up tenant for the report tests: Graph and Exchange stand-ins that
// answer the same requests the report makes.

const NOW = Date.parse('2026-12-03T12:00:00Z');
const DAY = 864e5;
const iso = (ms) => new Date(ms).toISOString();
const SKU = { SPB: 'sku-spb', FLOW: 'sku-flow', EXO: 'sku-exo' };

function err(status, code, message) {
  const e = new Error(message);
  e.status = status;
  e.code = code;
  return e;
}

const ROLE = { GLOBAL: '62e90394-69f5-4237-9190-012177145e10', EXCHANGE: '29232cdf-9323-42fd-ade2-1d097af3e4de', SECURITY: '194ae4cb-b126-40b2-bd5b-6091b380977d' };

function clients({ noPremium = false, noIntune = false, noExchange = false, evilName = false, ca = null, extra = {} } = {}) {
  const users = [
    { id: 'u-amy', displayName: 'Amy Clark', userPrincipalName: 'amy@contoso.com', mail: 'amy@contoso.com', accountEnabled: true, userType: 'Member', assignedLicenses: [{ skuId: SKU.SPB }], lastPasswordChangeDateTime: iso(NOW - 40 * DAY), createdDateTime: iso(NOW - 900 * DAY), jobTitle: 'Director' },
    { id: 'u-ben', displayName: 'Ben Jones', userPrincipalName: 'ben@contoso.com', mail: 'ben@contoso.com', accountEnabled: true, userType: 'Member', assignedLicenses: [{ skuId: SKU.SPB }], lastPasswordChangeDateTime: iso(NOW - 400 * DAY), createdDateTime: iso(NOW - 800 * DAY) },
    { id: 'u-cara', displayName: evilName ? '<img src=x onerror=alert(1)>' : 'Cara Patel', userPrincipalName: 'cara@contoso.com', mail: 'cara@contoso.com', accountEnabled: true, userType: 'Member', assignedLicenses: [{ skuId: SKU.SPB }, { skuId: SKU.EXO }], createdDateTime: iso(NOW - 300 * DAY) },
    { id: 'u-dan', displayName: 'Dan Old', userPrincipalName: 'dan@contoso.com', accountEnabled: false, userType: 'Member', assignedLicenses: [{ skuId: SKU.SPB }], createdDateTime: iso(NOW - 1200 * DAY) },
    { id: 'u-eve', displayName: 'Eve Guest', userPrincipalName: 'eve_partner.com#EXT#@contoso.onmicrosoft.com', accountEnabled: true, userType: 'Guest', assignedLicenses: [], createdDateTime: iso(NOW - 20 * DAY) },
  ];
  const premiumError = () => err(403, 'Authentication_RequestFromNonPremiumTenantOrB2CTenant', 'Neither tenant is B2C or tenant doesn\'t have premium license');

  const routes = [
    ...Object.entries(extra), // a test's own answers come first
    ['organization', () => ({ value: [{ id: 'tid-1', displayName: 'Contoso Ltd', createdDateTime: iso(NOW - 1500 * DAY), countryLetterCode: 'GB', city: 'Glenrothes', technicalNotificationMails: ['it@contoso.com'], onPremisesSyncEnabled: null }] })],
    ['domains', () => [
      { id: 'contoso.com', isDefault: true, isInitial: false, isVerified: true, authenticationType: 'Managed', supportedServices: ['Email', 'OfficeCommunicationsOnline'] },
      { id: 'contoso.onmicrosoft.com', isDefault: false, isInitial: true, isVerified: true, authenticationType: 'Managed', supportedServices: ['Email'] },
    ]],
    ['applications', () => [
      { id: 'a1', appId: 'app-scan', displayName: 'Scan to email', passwordCredentials: [{ displayName: 'old', endDateTime: iso(NOW - 300 * DAY) }, { displayName: 'printer', endDateTime: iso(NOW + 12 * DAY) }], keyCredentials: [] },
      { id: 'a2', appId: 'app-xero', displayName: 'Xero', passwordCredentials: [{ displayName: 'key', endDateTime: iso(NOW + 400 * DAY) }], keyCredentials: [{ usage: 'Verify', endDateTime: iso(NOW + 20 * DAY) }] },
      { id: 'a3', appId: 'app-none', displayName: 'No secrets', passwordCredentials: [], keyCredentials: [] },
    ]],
    ['servicePrincipals', () => [{ appId: 'sp-sso', displayName: 'Payroll SSO', preferredTokenSigningKeyEndDateTime: iso(NOW + 45 * DAY), accountEnabled: true }]],
    ['subscribedSkus', () => [
      { skuId: SKU.SPB, skuPartNumber: 'SPB', appliesTo: 'User', capabilityStatus: 'Enabled', consumedUnits: 4, prepaidUnits: { enabled: 5, warning: 0, suspended: 0 } },
      { skuId: SKU.EXO, skuPartNumber: 'EXCHANGESTANDARD', appliesTo: 'User', capabilityStatus: 'Enabled', consumedUnits: 1, prepaidUnits: { enabled: 1, warning: 0, suspended: 0 } },
      { skuId: SKU.FLOW, skuPartNumber: 'FLOW_FREE', appliesTo: 'User', capabilityStatus: 'Enabled', consumedUnits: 2, prepaidUnits: { enabled: 10000, warning: 0, suspended: 0 } },
      // A licence whose subscription ended after the customer moved to another one.
      { skuId: 'bbbbbbbb-0000-0000-0000-000000000009', skuPartNumber: 'O365_BUSINESS_ESSENTIALS', appliesTo: 'User', capabilityStatus: 'Suspended', consumedUnits: 0, prepaidUnits: { enabled: 0, warning: 0, suspended: 24 } },
    ]],
    ['directory/subscriptions', () => [
      { skuId: SKU.SPB, skuPartNumber: 'SPB', status: 'Enabled', totalLicenses: 5, isTrial: false, nextLifecycleDateTime: iso(NOW + 200 * DAY) },
      // An old subscription that ended, kept by Microsoft until it is deleted: not the one in use.
      { skuId: SKU.SPB, skuPartNumber: 'SPB', status: 'Suspended', totalLicenses: 3, isTrial: false, nextLifecycleDateTime: iso(NOW + 50 * DAY) },
      { skuId: SKU.EXO, skuPartNumber: 'EXCHANGESTANDARD', status: 'Enabled', totalLicenses: 1, isTrial: true, nextLifecycleDateTime: iso(NOW + 12 * DAY) },
      { skuId: SKU.FLOW, skuPartNumber: 'FLOW_FREE', status: 'Enabled', totalLicenses: 10000, isTrial: false, nextLifecycleDateTime: null },
      { skuId: 'bbbbbbbb-0000-0000-0000-000000000009', skuPartNumber: 'O365_BUSINESS_ESSENTIALS', status: 'Expired', totalLicenses: 24, isTrial: false, nextLifecycleDateTime: iso(NOW - 25 * DAY) },
    ]],
    ['security/secureScores?$top=90', () => {
      if (noPremium) throw err(403, 'Forbidden', 'Insufficient privileges to complete the operation.');
      return [{ currentScore: 41.5, maxScore: 120, createdDateTime: iso(NOW - DAY), averageComparativeScores: [{ basis: 'AllTenants', averageScore: 52.3 }], controlScores: [
        { controlName: 'MFARegistrationV2', controlCategory: 'Identity', score: 0 },
        { controlName: 'BlockLegacyAuthentication', controlCategory: 'Identity', score: 0 },
        { controlName: 'SelfServicePasswordReset', controlCategory: 'Identity', score: 1 },
        { controlName: 'AuditLogSearch', controlCategory: 'Data', score: 3 },
      ] }];
    }],
    ['security/secureScoreControlProfiles', () => [
      { id: 'MFARegistrationV2', title: 'Ensure all users can complete multifactor authentication', maxScore: 9, userImpact: 'Moderate', actionUrl: 'https://entra.microsoft.com/#view/Microsoft_AAD_IAM/IdentityProtectionMenuBlade/~/MfaPolicy', controlStateUpdates: [{ state: 'Default', updatedDateTime: iso(NOW - 9 * DAY) }, { state: 'Ignored', updatedBy: 'admin@contoso.com', comment: 'Waiting for <b>phones</b>', updatedDateTime: iso(NOW - 2 * DAY) }], remediationImpact: 'Users will be prompted to register for MFA the next time they sign in.', remediation: '<p>To register users:</p><ol><li>Go to the <a href="https://entra.microsoft.com">Entra admin center</a>.</li><li>Select <b>Protection</b> &gt; <b>Identity protection</b>.</li></ol>' },
      { id: 'BlockLegacyAuthentication', title: 'Block legacy authentication', maxScore: 8, userImpact: 'Unknown', actionUrl: 'https://evil.example/phish', remediationImpact: 'Users of older mail apps that use basic sign-in will be blocked.<br>Modern Outlook is not affected.', remediation: 'Create a Conditional Access policy that blocks legacy authentication &amp; test it in report-only mode first.' },
      { id: 'SelfServicePasswordReset', title: 'Enable self-service password reset', maxScore: 1, userImpact: 'Moderate' },
      { id: 'AuditLogSearch', title: 'Turn on audit log search', maxScore: 3, userImpact: 'Low' },
    ]],
    ['users?$top=999&$select=id,signInActivity', () => {
      if (noPremium) throw premiumError();
      return users.map((u, i) => ({ id: u.id, signInActivity: { lastSignInDateTime: iso(NOW - (i === 2 ? 200 : i + 1) * DAY) } }));
    }],
    ['users?', () => users],
    ['reports/authenticationMethods/userRegistrationDetails', () => {
      if (noPremium) throw premiumError();
      return [
        { id: 'u-amy', isMfaRegistered: true, methodsRegistered: ['microsoftAuthenticatorPush', 'mobilePhone'] },
        { id: 'u-ben', isMfaRegistered: false, methodsRegistered: ['email'] },
        { id: 'u-cara', isMfaRegistered: true, methodsRegistered: ['softwareOneTimePasscode'] },
        { id: 'u-dan', isMfaRegistered: false, methodsRegistered: [] },
      ];
    }],
    ['users/u-amy/authentication/methods', () => [{ '@odata.type': '#microsoft.graph.passwordAuthenticationMethod' }, { '@odata.type': '#microsoft.graph.microsoftAuthenticatorAuthenticationMethod' }, { '@odata.type': '#microsoft.graph.phoneAuthenticationMethod' }]],
    ['users/u-ben/authentication/methods', () => [{ '@odata.type': '#microsoft.graph.passwordAuthenticationMethod' }]],
    ['users/u-cara/authentication/methods', () => [{ '@odata.type': '#microsoft.graph.passwordAuthenticationMethod' }, { '@odata.type': '#microsoft.graph.softwareOathAuthenticationMethod' }]],
    ['directoryRoles?$expand=members', () => [
      { displayName: 'Exchange Administrator', roleTemplateId: ROLE.EXCHANGE, members: [{ id: 'u-cara', displayName: users[2].displayName, userPrincipalName: 'cara@contoso.com', '@odata.type': '#microsoft.graph.user' }] },
      { displayName: 'Global Administrator', roleTemplateId: ROLE.GLOBAL, members: [
        { id: 'u-amy', displayName: 'Amy Clark', userPrincipalName: 'amy@contoso.com', '@odata.type': '#microsoft.graph.user' },
        { id: 'u-ben', displayName: 'Ben Jones', userPrincipalName: 'ben@contoso.com', '@odata.type': '#microsoft.graph.user' },
      ] },
      { displayName: 'Directory Readers', members: [{ id: 'sp-1', appDisplayName: 'Backup app', displayName: 'Backup app', '@odata.type': '#microsoft.graph.servicePrincipal' }] },
      { displayName: 'Helpdesk Administrator', members: [] },
    ]],
    ['groups/g1/members/$count', () => ({ text: '4' })],
    ['groups/g2/members/$count', () => ({ text: '3' })],
    ['groups/g3/members/$count', () => ({ text: '2' })],
    ['groups?', () => [
      { id: 'g1', displayName: 'All Staff', groupTypes: ['Unified'], mailEnabled: true, securityEnabled: false, mail: 'allstaff@contoso.com', createdDateTime: iso(NOW - 700 * DAY) },
      { id: 'g2', displayName: 'Sales', groupTypes: [], mailEnabled: true, securityEnabled: false, mail: 'sales@contoso.com' },
      { id: 'g3', displayName: 'IT', groupTypes: [], mailEnabled: false, securityEnabled: true },
    ]],
    ['devices?', () => [
      { displayName: 'CON-LT-01', operatingSystem: 'Windows', operatingSystemVersion: '10.0.26100', trustType: 'AzureAd', isCompliant: true, approximateLastSignInDateTime: iso(NOW - 2 * DAY), accountEnabled: true },
      { displayName: 'Amy iPhone', operatingSystem: 'iOS', operatingSystemVersion: '18.1', trustType: 'Workplace', isCompliant: null, approximateLastSignInDateTime: iso(NOW - 120 * DAY), accountEnabled: true },
    ]],
    ['deviceManagement/managedDevices?', () => {
      if (noIntune) throw err(400, 'BadRequest', 'Request not applicable to target tenant.');
      return [{ deviceName: 'CON-LT-01', userPrincipalName: 'amy@contoso.com', operatingSystem: 'Windows', osVersion: '10.0.26100', complianceState: 'compliant', lastSyncDateTime: iso(NOW - DAY), manufacturer: 'Dell', model: 'Latitude 5450', serialNumber: 'ABC123' }];
    }],
    ['policies/identitySecurityDefaultsEnforcementPolicy', () => ({ isEnabled: false })],
    ['policies/authorizationPolicy', () => ({ allowInvitesFrom: 'everyone', defaultUserRolePermissions: { permissionGrantPoliciesAssigned: ['ManagePermissionGrantsForSelf.microsoft-user-default-legacy'] } })],
    ['identity/conditionalAccess/policies', () => {
      if (noPremium) throw premiumError();
      return ca || [
        { displayName: 'Require MFA for admins', state: 'enabled', modifiedDateTime: iso(NOW - 30 * DAY), conditions: { users: { includeRoles: [ROLE.GLOBAL, ROLE.EXCHANGE] }, applications: { includeApplications: ['All'] }, clientAppTypes: ['all'] }, grantControls: { operator: 'OR', builtInControls: ['mfa'] } },
        { displayName: 'Block legacy sign-in', state: 'enabledForReportingButNotEnforced', conditions: { users: { includeUsers: ['All'] }, applications: { includeApplications: ['All'] }, clientAppTypes: ['exchangeActiveSync', 'other'] }, grantControls: { operator: 'OR', builtInControls: ['block'] } },
      ];
    }],
    // Signs for the compromise checks: Cara has several; Ben only had an admin role added.
    ['identityProtection/riskyUsers', () => noPremium ? (() => { throw premiumError(); })() : [{ id: 'u-cara', userPrincipalName: 'cara@contoso.com', userDisplayName: 'Cara Patel', riskLevel: 'high', riskState: 'atRisk', riskDetail: 'none', riskLastUpdatedDateTime: iso(NOW - 2 * DAY) }]],
    ['security/alerts_v2', () => [
      { id: 'a1', title: 'Suspicious inbox manipulation rule', severity: 'medium', status: 'new', category: 'Persistence', serviceSource: 'microsoftDefenderForOffice365', createdDateTime: iso(NOW - 2 * DAY), lastUpdateDateTime: iso(NOW - DAY), description: 'A suspicious inbox rule was set on a mailbox.', recommendedActions: 'Check the rule and the sign-ins.', alertWebUrl: 'https://security.microsoft.com/alerts/a1', evidence: [{ '@odata.type': '#microsoft.graph.security.mailboxEvidence', primaryAddress: 'cara@contoso.com', userAccount: { userPrincipalName: 'cara@contoso.com' } }] },
      { id: 'a2', title: 'Email reported by user as malware or phish', severity: 'informational', status: 'new', category: 'InitialAccess', serviceSource: 'microsoftDefenderForOffice365', createdDateTime: iso(NOW - 5 * DAY), evidence: [] },
    ]],
    ['auditLogs/directoryAudits', () => [
      { activityDisplayName: 'Add member to role', activityDateTime: iso(NOW - 6 * DAY), result: 'success', initiatedBy: { user: { userPrincipalName: 'amy@contoso.com' } }, targetResources: [{ userPrincipalName: 'ben@contoso.com', modifiedProperties: [{ displayName: 'Role.DisplayName', newValue: '"Global Administrator"' }] }] },
      { activityDisplayName: 'User registered security info', activityDateTime: iso(NOW - 2 * DAY), result: 'success', initiatedBy: { user: { userPrincipalName: 'cara@contoso.com' } }, targetResources: [{ userPrincipalName: 'cara@contoso.com' }] },
      { activityDisplayName: 'Consent to application', activityDateTime: iso(NOW - 9 * DAY), result: 'success', initiatedBy: { user: { userPrincipalName: 'amy@contoso.com' } }, targetResources: [{ displayName: 'Calendar Helper' }] },
    ]],
    ['auditLogs/signIns', () => noPremium ? (() => { throw premiumError(); })() : [
      ...['amy', 'amy', 'ben', 'cara', 'dan'].map((u, i) => ({ userPrincipalName: `${u}@contoso.com`, createdDateTime: iso(NOW - (i + 1) * 3600e3), location: { countryOrRegion: 'GB', city: 'Glenrothes' }, ipAddress: '81.2.69.1', appDisplayName: 'Office 365' })),
      { userPrincipalName: 'cara@contoso.com', createdDateTime: iso(NOW - 30 * 3600e3), location: { countryOrRegion: 'NG', city: 'Lagos' }, ipAddress: '102.89.1.1', appDisplayName: 'Office 365 Exchange Online' },
    ]],
    ['admin/sharepoint/settings', () => ({ sharingCapability: 'externalUserAndGuestSharing', sharingDomainRestrictionMode: 'none', isResharingByExternalUsersEnabled: true, isRequireAcceptingUserToMatchInvitedUserEnabled: false, isLegacyAuthProtocolsEnabled: true, isUnmanagedSyncAppForTenantRestricted: false, idleSessionSignOut: { isEnabled: false }, isSiteCreationEnabled: true })],
    ['directoryRoleTemplates', () => [{ id: ROLE.GLOBAL, displayName: 'Global Administrator' }, { id: ROLE.EXCHANGE, displayName: 'Exchange Administrator' }, { id: ROLE.SECURITY, displayName: 'Security Administrator' }]],
    ['groups/g3/transitiveMembers', () => [{ id: 'u-amy' }]],
  ];

  const route = (p) => {
    const r = routes.find(([prefix]) => p === prefix || (prefix.endsWith('?') && p.startsWith(prefix)) || p.startsWith(`${prefix}?`) || p === prefix);
    if (!r) throw err(404, 'NotFound', `no route ${p}`);
    return r[1](p);
  };
  const graph = {
    async get(p) {
      // Like Graph: a list comes back as { value: [...] }.
      const v = route(p);
      return Array.isArray(v) ? { value: v } : v;
    },
    async all(p) {
      const v = route(p);
      return Array.isArray(v) ? v : v.value;
    },
  };

  const mb = (DisplayName, address, type, extra = {}) => ({ DisplayName, UserPrincipalName: address, PrimarySmtpAddress: address, RecipientTypeDetails: type, ProhibitSendReceiveQuota: '50 GB (53,687,091,200 bytes)', ArchiveStatus: 'None', EmailAddresses: [`SMTP:${address}`], WhenCreated: '/Date(1700000000000)/', ...extra });
  const mailboxes = [
    mb('Amy Clark', 'amy@contoso.com', 'UserMailbox', { ArchiveStatus: 'Active', EmailAddresses: ['SMTP:amy@contoso.com', 'smtp:a.clark@contoso.com'] }),
    mb('Ben Jones', 'ben@contoso.com', 'UserMailbox', { ForwardingSmtpAddress: 'smtp:ben@gmail.com', DeliverToMailboxAndForward: true }),
    mb(users[2].displayName, 'cara@contoso.com', 'UserMailbox'),
    mb('Info', 'info@contoso.com', 'SharedMailbox'),
    mb('Boardroom', 'boardroom@contoso.com', 'RoomMailbox'),
    mb('Discovery', 'disc@contoso.com', 'DiscoveryMailbox'),
  ];
  const stats = {
    'amy@contoso.com': { TotalItemSize: '46.2 GB (49,606,872,064 bytes)', ItemCount: 120044, LastUserActionTime: iso(NOW - DAY) },
    'ben@contoso.com': { TotalItemSize: '800 MB (838,860,800 bytes)', ItemCount: 5100, LastUserActionTime: iso(NOW - 3 * DAY) },
    'cara@contoso.com': { TotalItemSize: '1.1 GB (1,181,116,006 bytes)', ItemCount: 9001 },
    'info@contoso.com': { TotalItemSize: '2 GB (2,147,483,648 bytes)', ItemCount: 20000 },
    'boardroom@contoso.com': { TotalItemSize: '10 MB (10,485,760 bytes)', ItemCount: 300 },
  };
  const cmdlets = {
    'Get-Mailbox': () => mailboxes,
    'Get-MailboxStatistics': (p) => (stats[p.Identity] ? [stats[p.Identity]] : []),
    'Get-CASMailbox': () => mailboxes.map((m) => ({ PrimarySmtpAddress: m.PrimarySmtpAddress, PopEnabled: m.DisplayName === 'Ben Jones', ImapEnabled: false, ActiveSyncEnabled: true, OWAEnabled: true, MAPIEnabled: true, SmtpClientAuthenticationDisabled: null })),
    'Get-MailboxPermission': () => [
      { User: 'NT AUTHORITY\\SELF', AccessRights: ['FullAccess, ReadPermission'], IsInherited: false, Deny: false },
      { User: 'amy@contoso.com', AccessRights: ['FullAccess'], IsInherited: false, Deny: false },
      { User: 'admin@contoso.com', AccessRights: ['FullAccess'], IsInherited: true, Deny: false },
    ],
    'Get-MailContact': () => [{ DisplayName: 'Accountant', ExternalEmailAddress: 'SMTP:books@accountants.co.uk' }],
    'Get-MailUser': () => [{ DisplayName: 'Contractor', ExternalEmailAddress: 'SMTP:sam@contractor.com', UserPrincipalName: 'sam@contoso.com', RecipientTypeDetails: 'MailUser' }],
    'Get-MobileDevice': () => [{ FriendlyName: 'Amy iPhone', DeviceModel: 'iPhone15,2', DeviceOS: 'iOS 18.1', UserDisplayName: 'EURPR01A001.prod.outlook.com/Microsoft Exchange Hosted Organizations/contoso.onmicrosoft.com/Amy Clark', FirstSyncTime: iso(NOW - 300 * DAY), DeviceAccessState: 'Allowed', ClientType: 'Outlook' }],
    'Get-TransportRule': () => [{ Name: 'External sender warning', State: 'Enabled', Priority: 0, Mode: 'Enforce', Description: 'If the message:\r\n\tIs received from Outside the organisation\r\nTake the following actions:\r\n\tPrepend the subject with [EXTERNAL]' }],
    'Get-InboundConnector': () => [],
    'Get-OutboundConnector': () => [{ Name: 'To scanner relay', Enabled: true, ConnectorType: 'Partner', RecipientDomains: ['*'], SmartHosts: ['relay.mailfilter.net'], TlsSettings: 'EncryptionOnly' }],
    'Get-DkimSigningConfig': () => [{ Domain: 'contoso.com', Enabled: false, Status: 'CnameMissing' }, { Domain: 'contoso.onmicrosoft.com', Enabled: true, Status: 'Valid' }],
    'Get-OrganizationConfig': () => [{ AuditDisabled: false, OAuth2ClientProfileEnabled: true }],
    'Get-TransportConfig': () => [{ SmtpClientAuthenticationDisabled: false }],
    'Get-AdminAuditLogConfig': () => [{ UnifiedAuditLogIngestionEnabled: true }],
    // Cara's mailbox has been taken over: a rule sends payment mail outside and hides it.
    // Amy has an ordinary rule.
    'Get-InboxRule': (p) =>
      ({
        'cara@contoso.com': [{ Name: '..', Enabled: true, ForwardTo: ['"Mail" [SMTP:collect@freemail.example]'], DeleteMessage: false, MoveToFolder: 'RSS Feeds', MarkAsRead: true, SubjectOrBodyContainsWords: ['invoice', 'payment', 'bank'] }],
        'amy@contoso.com': [{ Name: 'Newsletters', Enabled: true, MoveToFolder: 'Newsletters', From: ['news@shop.example'] }],
      })[p.Mailbox] || [],
    'Get-MessageTraceV2': () => [
      { Received: iso(NOW - 3600e3), SenderAddress: 'amy@contoso.com', RecipientAddress: 'client@example.com', Subject: 'Quote', Status: 'Delivered', Size: 51200 },
      { Received: iso(NOW - 7200e3), SenderAddress: 'noreply@spam.example', RecipientAddress: 'info@contoso.com', Subject: 'You won', Status: 'Quarantined', Size: 2048 },
      { Received: iso(NOW - 600e3), SenderAddress: 'ben@contoso.com', RecipientAddress: 'ben@gmail.com', Subject: 'FW: invoice', Status: 'Delivered', Size: 120000 },
    ],
  };
  const exchange = noExchange
    ? null
    : {
        async run(name, params = {}) {
          if (!cmdlets[name]) throw err(400, 'x', `The term '${name}' is not recognized`);
          return cmdlets[name](params);
        },
      };
  return { graph, exchange };
}

module.exports = { ROLE, clients, NOW };
