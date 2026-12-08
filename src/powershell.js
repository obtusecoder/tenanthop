'use strict';
// Microsoft 365 PowerShell for one tenant: the jobs in the PowerShell menu (settings that can
// only be changed from the command line) and a window to type commands into yourself.
//
// TenantHop writes the script and opens it in a PowerShell window. It connects to the
// services the job needs, for this tenant, with the admin account filled in; you sign in
// (and do MFA) in Microsoft's own sign-in window. The password is never put in the script.
// Jobs that change something show the commands and ask before running them.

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
    help: 'Full Access and Send As permissions on a mailbox (not counting the system\'s own).',
    inputs: [mailbox()],
    run: () => `Write-Host 'Full Access:' -ForegroundColor Cyan
Get-MailboxPermission -Identity $Mailbox | Where-Object { -not $_.IsInherited -and $_.User -notlike 'NT AUTHORITY\\*' } | Format-Table User, AccessRights -AutoSize
Write-Host 'Send As:' -ForegroundColor Cyan
Get-RecipientPermission -Identity $Mailbox | Where-Object { $_.Trustee -notlike 'NT AUTHORITY\\*' } | Format-Table Trustee, AccessRights -AutoSize`,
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
    help: 'Lets one mailbox send with SMTP AUTH, for a scanner or an old app, even when it\'s off for the organisation (on), or stops it (off).',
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
    help: 'SMTP AUTH, Focused Inbox, Direct Send, the audit log and whether organisation customisation is turned on.',
    inputs: [],
    run: () => `Get-OrganizationConfig | Format-List IsDehydrated, FocusedInboxOn, RejectDirectSend, AllowPlusAddressInRecipients, AuditDisabled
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
    help: 'Turns SMTP AUTH on or off for every mailbox that doesn\'t have its own setting. Microsoft recommends off; turn it on for single mailboxes instead.',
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
    help: 'Rejects mail sent to your mailboxes from your own domains by devices or services that don\'t sign in (Direct Send), which spoofers use. Check scanners and apps first: ones that send without signing in will stop working.',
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
    help: 'Turns on the unified audit log (who did what, searchable in Purview). If it says organisation customisation is needed, run that job first.',
    inputs: [],
    run: () => `Set-AdminAuditLogConfig -UnifiedAuditLogIngestionEnabled $true
Get-AdminAuditLogConfig | Format-List UnifiedAuditLogIngestionEnabled`,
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
    run: () => `Update-MgUser -UserId $Mailbox -PasswordPolicies $(if ($State -eq 'on') { 'DisablePasswordExpiration' } else { 'None' })
Get-MgUser -UserId $Mailbox -Property UserPrincipalName, PasswordPolicies | Format-List UserPrincipalName, PasswordPolicies`,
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
];

const DEFAULT_GRAPH_SCOPES = ['User.Read.All', 'Group.Read.All', 'Directory.Read.All'];

function taskById(id) {
  return TASKS.find((t) => t.id === id) || null;
}

/**
 * Checks what came from the window. Returns the clean values, or throws PS_BAD_INPUT.
 * Text: one line, no more than 320 characters. Choices: only their listed values.
 */
function cleanValues(task, values = {}) {
  const out = {};
  for (const input of task.inputs) {
    const raw = values[input.name];
    if (input.kind === 'choice') {
      const ok = input.options.map(([v]) => v);
      if (!ok.includes(raw)) throw Object.assign(new Error('PS_BAD_INPUT'), { detail: `Choose ${input.label.toLowerCase()}.` });
      out[input.name] = raw;
    } else {
      const v = String(raw ?? '').replace(/[\r\n\t]+/g, ' ').trim();
      if (!v) throw Object.assign(new Error('PS_BAD_INPUT'), { detail: `Fill in ${input.label.toLowerCase()}.` });
      if (v.length > 320) throw Object.assign(new Error('PS_BAD_INPUT'), { detail: `${input.label} is too long.` });
      out[input.name] = v;
    }
  }
  return out;
}

// $Mailbox, $User... from the inputs: the job's commands use these, never the raw text.
const varName = (name) => name.charAt(0).toUpperCase() + name.slice(1);

/**
 * How to reach the tenant.
 *   upn: the admin account; tenant: tenant ID or domain for Graph and Teams (may be '');
 *   org: the domain for -DelegatedOrganization when signing in with a partner (MSP) account;
 *   spoAdmin: SharePoint admin address, if known.
 */
function connectLines(service, c, scopes) {
  const deleg = c.partner && c.org ? ` -DelegatedOrganization ${q(c.org)}` : '';
  switch (service) {
    case 'exchange':
      return `Connect-ExchangeOnline -UserPrincipalName ${q(c.upn)} -ShowBanner:$false${deleg}`;
    case 'compliance':
      return `Connect-IPPSSession -UserPrincipalName ${q(c.upn)}${deleg}`;
    case 'graph':
      return `Connect-MgGraph ${c.tenant ? `-TenantId ${q(c.tenant)} ` : ''}-Scopes ${scopes.map(q).join(', ')} -ContextScope Process -NoWelcome`;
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

/**
 * The whole script for a window.
 * @param {object} o
 *   tenantName, conn (see connectLines), task (id) and values, or services (manual window)
 */
function buildScript({ tenantName, conn, taskId = '', values = {}, services = [], graphScopes = [] }) {
  const task = taskId ? taskById(taskId) : null;
  if (taskId && !task) throw new Error('PS_BAD_INPUT');
  const v = task ? cleanValues(task, values) : {};
  const list = task ? [task.service] : [...new Set(services)].filter((s) => SERVICES[s]);
  if (!list.length) throw Object.assign(new Error('PS_BAD_INPUT'), { detail: 'Choose at least one service to connect to.' });
  const scopes = [...new Set([...(task && task.scopes ? task.scopes : graphScopes.length ? graphScopes : DEFAULT_GRAPH_SCOPES)].map((s) => String(s).trim()).filter((s) => /^[A-Za-z.]{3,80}$/.test(s)))];
  if (list.includes('graph') && !scopes.length) throw Object.assign(new Error('PS_BAD_INPUT'), { detail: 'Give at least one Microsoft Graph permission, e.g. User.Read.All.' });

  const L = [];
  L.push(`$Host.UI.RawUI.WindowTitle = ${q(`TenantHop PowerShell: ${tenantName}${task ? ` - ${task.title}` : ''}`)}`);
  L.push(`Write-Host ${q(`${tenantName}${c2(conn)}`)} -ForegroundColor Cyan`);
  L.push(`Write-Host 'Sign in with ${q(conn.upn).slice(1, -1)} when Microsoft asks. TenantHop never gives PowerShell the password.' -ForegroundColor DarkGray`);
  L.push(MODULE_HELPER);
  L.push('$THConnected = @{}');
  for (const s of list) {
    const svc = SERVICES[s];
    L.push(`Write-Host ''; Write-Host ${q(`Connecting to ${svc.name}...`)}`);
    L.push(`if (Use-THModule ${q(svc.module)} ${q(svc.install || svc.module)}) {
  try {
${indent(connectLines(s, conn, scopes), 4)}
    $THConnected[${q(s)}] = $true
    Write-Host ${q(`Connected to ${svc.name}.`)} -ForegroundColor Green
  } catch { Write-Host "${svc.name}: $($_.Exception.Message)" -ForegroundColor Red }
}`);
  }
  if (task) {
    // The inputs become variables, so a value is always data, never code.
    for (const [k, val] of Object.entries(v)) L.push(`$${varName(k)} = ${q(val)}`);
    const body = task.run(v);
    L.push(`$THTask = {
$ErrorActionPreference = 'Stop'
${body}
}`);
    L.push(`Write-Host ''
if (-not $THConnected[${q(task.service)}]) { Write-Host ${q(`Not connected to ${SERVICES[task.service].name}, so "${task.title}" didn't run.`)} -ForegroundColor Red }
else {
  Write-Host ${q(task.title)} -ForegroundColor Cyan
${task.inputs
  .map((i) => `  Write-Host (${q(`  ${i.label}: `)} + $${varName(i.name)})`)
  .join('\n')}
${
  task.change
    ? `  Write-Host 'It will run:' -ForegroundColor DarkGray
  Write-Host $THTask.ToString().Trim() -ForegroundColor DarkGray
  if ((Read-Host 'Make this change? (Y/N)') -match '^[Yy]') {
    try { & $THTask; Write-Host 'Done.' -ForegroundColor Green } catch { Write-Host "It didn't work: $($_.Exception.Message)" -ForegroundColor Red }
  } else { Write-Host 'Nothing was changed.' -ForegroundColor Yellow }`
    : `  try { & $THTask } catch { Write-Host "It didn't work: $($_.Exception.Message)" -ForegroundColor Red }`
}
}`);
  }
  L.push(`Write-Host ''
Write-Host 'Still connected: type more commands here, or close the window when you are done.' -ForegroundColor DarkGray`);
  return L.join('\n');

  function c2(c) {
    return c.partner && c.org ? ` (through your partner account, as ${c.org})` : c.tenant ? ` (${c.tenant})` : '';
  }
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
    tasks: TASKS.map(({ id, group, service, title, help, inputs, change }) => ({ id, group, service, title, help, inputs, change: !!change })),
  };
}

module.exports = { q, buildScript, encode, scriptFile, windowsLaunch, menu, taskById, cleanValues, TASKS, SERVICES };
