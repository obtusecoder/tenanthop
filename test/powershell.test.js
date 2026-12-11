'use strict';
// The PowerShell menu: the scripts it writes are safe and connect the right way.

const test = require('node:test');
const assert = require('node:assert/strict');
const { q, buildScript, encode, menu, TASKS, cleanValues } = require('../src/powershell');

const conn = { upn: 'admin@contoso.com', tenant: '9f3c2a1e-77b0-4c1d-8a52-1e0f4d7b0a11', partner: false, org: 'contoso.onmicrosoft.com', spoAdmin: 'https://contoso-admin.sharepoint.com/' };

test('quoting: values are PowerShell strings, including curly quotes and new lines', () => {
  assert.equal(q("O'Brien"), "'O''Brien'");
  assert.equal(q('O\u2019Brien'), "'O\u2019\u2019Brien'", 'a curly quote also ends a string in PowerShell');
  assert.equal(q('a\nb'), "'a b'");
  assert.equal(q('$(Remove-Item C:\\)'), "'$(Remove-Item C:\\)'", 'single quotes: nothing inside runs');
});

test('a job: connects to its service, turns inputs into variables, asks before changing', () => {
  const s = buildScript({ tenantName: 'Contoso', conn, taskId: 'cal-grant', values: { mailbox: "reception@contoso.com'; Remove-Mailbox x; '", user: 'sam@contoso.com', access: 'Reviewer' } });
  assert.match(s, /\$THp = @\{ UserPrincipalName = 'admin@contoso\.com'; ShowBanner = \$false \}\s+.*DisableWAM.*\s+Connect-ExchangeOnline @THp\s/);
  assert.doesNotMatch(s, /DelegatedOrganization/);
  // The odd mailbox name is one string in a variable, not code.
  assert.ok(s.includes("$Mailbox = 'reception@contoso.com''; Remove-Mailbox x; '''"));
  assert.match(s, /\$Access = 'Reviewer'/);
  assert.match(s, /Make this change\? \(Y\/N\)/);
  assert.doesNotMatch(s, /-Password\b|ConvertTo-SecureString/, 'no password in the script');
});

test('a job that only looks does not ask', () => {
  const s = buildScript({ tenantName: 'Contoso', conn, taskId: 'cal-show', values: { mailbox: 'reception@contoso.com' } });
  assert.doesNotMatch(s, /Make this change/);
  assert.match(s, /Get-MailboxFolderPermission/);
});

test('partner (MSP) account: Exchange is told which customer', () => {
  const s = buildScript({ tenantName: 'Contoso', conn: { ...conn, upn: 'me@ourmsp.com', partner: true }, taskId: 'org-settings' });
  assert.match(s, /UserPrincipalName = 'me@ourmsp\.com'.*\s+.*DisableWAM.*\s+Connect-ExchangeOnline @THp -DelegatedOrganization 'contoso\.onmicrosoft\.com'/);
});

test('Graph jobs: the tenant, the permissions the job needs, and nothing saved to disk', () => {
  const s = buildScript({ tenantName: 'Contoso', conn, taskId: 'user-pwexpiry', values: { mailbox: 'scanner@contoso.com', state: 'on' } });
  assert.match(s, /Connect-MgGraph -TenantId '9f3c2a1e-77b0-4c1d-8a52-1e0f4d7b0a11' -Scopes 'User\.ReadWrite\.All' -ContextScope Process -NoWelcome/);
});

test('type commands yourself: every service ticked, Graph permissions checked', () => {
  const s = buildScript({ tenantName: 'Contoso', conn, services: ['exchange', 'graph', 'teams', 'compliance', 'sharepoint', 'nonsense'], graphScopes: ['User.Read.All', 'evil; Remove-Item'] });
  for (const c of ['Connect-ExchangeOnline', 'Connect-MgGraph', 'Connect-MicrosoftTeams', 'Connect-IPPSSession', 'Connect-SPOService']) assert.ok(s.includes(c), c);
  assert.match(s, /-Scopes 'User\.Read\.All' -ContextScope/, 'odd permission names are dropped');
  assert.ok(s.includes("$spo = 'https://contoso-admin.sharepoint.com/'"));
  assert.throws(() => buildScript({ tenantName: 'C', conn, services: [] }), /PS_BAD_INPUT/);
});

test('inputs: required, one line, choices only from the list', () => {
  const task = TASKS.find((t) => t.id === 'cal-grant');
  assert.throws(() => cleanValues(task, { mailbox: '', user: 'a', access: 'Reviewer' }), (e) => e.message === 'PS_BAD_INPUT' && /calendar of/i.test(e.detail));
  assert.throws(() => cleanValues(task, { mailbox: 'a', user: 'b', access: 'Owner; Remove-Item' }), /PS_BAD_INPUT/);
  assert.deepEqual(cleanValues(task, { mailbox: ' a@b.com\n', user: 'Default', access: 'Owner' }), { mailbox: 'a@b.com', user: 'Default', access: 'Owner' });
  assert.throws(() => buildScript({ tenantName: 'C', conn, taskId: 'no-such-job' }), /PS_BAD_INPUT/);
});

test('every job builds', () => {
  for (const t of TASKS) {
    const values = Object.fromEntries(t.inputs.map((i) => [i.name, i.kind === 'choice' ? i.options[0][0] : i.kind === 'check' ? 'yes' : i.pattern ? i.placeholder : 'someone@contoso.com']));
    const s = buildScript({ tenantName: 'A tenant with a long name Ltd', conn, taskId: t.id, values });
    // Windows gets a file; elsewhere it's one argument, which can be far longer.
    assert.ok(encode(s).length < 120000, `${t.id}: ${encode(s).length}`);
  }
  assert.equal(Buffer.from(encode('hi'), 'base64').toString('utf16le'), 'hi');
});

test('the menu sent to the window has no code in it', () => {
  const m = menu();
  assert.ok(m.tasks.length >= 15);
  assert.ok(m.tasks.every((t) => !('run' in t)));
});

test('Windows: opened through cmd "start" so it gets a window, with a short command line', () => {
  const { windowsLaunch, scriptFile } = require('../src/powershell');
  const how = windowsLaunch('C:\\Program Files\\PowerShell\\7\\pwsh.exe', 'C:\\Users\\Sam Smith\\AppData\\Local\\Temp\\tenanthop-ps-0123456789ab.ps1');
  assert.equal(how.command, 'cmd.exe');
  assert.deepEqual(how.args.slice(0, 3), ['/d', '/s', '/c']);
  assert.equal(
    how.args[3],
    '"start "TenantHop PowerShell" "C:\\Program Files\\PowerShell\\7\\pwsh.exe" -NoExit -NoLogo -ExecutionPolicy Bypass -File "C:\\Users\\Sam Smith\\AppData\\Local\\Temp\\tenanthop-ps-0123456789ab.ps1""'
  );
  assert.ok(how.args[3].length < 8000, "within cmd's limit");
  assert.throws(() => windowsLaunch('C:\\x.exe', 'C:\\a&b.ps1'), /PS_BAD_PATH/);
  const f = scriptFile('Write-Host 1\nWrite-Host 2');
  assert.ok(f.startsWith('\uFEFFRemove-Item -LiteralPath $PSCommandPath'), 'BOM, then it deletes itself');
  assert.ok(f.endsWith('Write-Host 1\r\nWrite-Host 2'));
});

// ---------------------------------------------------------------- 1.8: jobs with steps

test('hacked account: connects to Graph and Exchange, each change asked on its own, summary for the ticket', () => {
  const s = buildScript({ tenantName: 'Contoso', conn, taskId: 'user-hacked', values: { mailbox: 'sam@contoso.com', block: 'yes', revoke: 'yes', reset: 'no' } });
  assert.match(s, /Connect-MgGraph[^\n]*'UserAuthenticationMethod\.Read\.All'/);
  assert.match(s, /Connect-ExchangeOnline/);
  assert.match(s, /function Invoke-THStep/);
  assert.match(s, /\$Block = 'yes'/);
  assert.match(s, /\$Reset = 'no'/);
  assert.match(s, /Invoke-THStep "Block sign-in" \{ Update-MgUser -UserId \$Mailbox -AccountEnabled:\$false \} -Change/);
  assert.match(s, /Show-THSummary/);
  assert.match(s, /if \(-not \$THConnected\['graph'\]\) \{/, 'runs once Graph is connected (locking the account matters most)');
  // The sign-in log filter escapes quotes for Graph too.
  assert.ok(s.includes(`Get-MgAuditLogSignIn -Filter "userId eq '$($u.Id)'"`));
});

test('leaver: out-of-office text is kept as safe HTML lines', () => {
  const s = buildScript({
    tenantName: 'Contoso',
    conn,
    taskId: 'user-leaver',
    values: { mailbox: 'sam@contoso.com', manager: '', ooo: "Sam has left.\nEmail <info@contoso.com> & we'll help.", block: 'yes', reset: 'yes', revoke: 'yes', shared: 'yes', hide: 'no', groups: 'yes', licences: 'yes' },
  });
  assert.ok(s.includes("$Ooo = 'Sam has left.<br>Email &lt;info@contoso.com&gt; &amp; we''ll help.'"));
  assert.ok(s.includes("$Manager = ''"));
  assert.match(s, /Set-Mailbox -Identity \$Mailbox -Type Shared/);
});

test('new starter: Exchange only when distribution lists or shared mailboxes are wanted; username checked', () => {
  const base = { first: 'Sam', last: 'Smith', username: '', domain: 'contoso.com', title: '', department: '', country: 'GB', groups: '', mailboxes: '', licence: 'yes' };
  const graphOnly = buildScript({ tenantName: 'Contoso', conn, taskId: 'user-starter', values: base });
  assert.doesNotMatch(graphOnly, /Connect-ExchangeOnline/);
  assert.match(graphOnly, /'SPB' = 'Microsoft 365 Business Premium'/, 'licence names as in reports');
  const both = buildScript({ tenantName: 'Contoso', conn, taskId: 'user-starter', values: { ...base, mailboxes: 'info@contoso.com' } });
  assert.match(both, /Connect-ExchangeOnline/);
  assert.throws(() => buildScript({ tenantName: 'C', conn, taskId: 'user-starter', values: { ...base, username: 'sam smith@x' } }), (e) => /letters, numbers/.test(e.detail));
  assert.throws(() => buildScript({ tenantName: 'C', conn, taskId: 'user-starter', values: { ...base, domain: 'not a domain' } }), (e) => /domain/.test(e.detail));
});

test('message trace: needs a sender or a recipient', () => {
  assert.throws(() => buildScript({ tenantName: 'C', conn, taskId: 'mail-trace', values: { sender: '', recipient: '', days: '2' } }), (e) => /From, To/.test(e.detail));
  const s = buildScript({ tenantName: 'C', conn, taskId: 'mail-trace', values: { sender: 'x@y.com', recipient: '', days: '2' } });
  assert.match(s, /Get-MessageTraceV2/);
  assert.match(s, /\$Days = '2'/);
});

test('ticks arrive as yes/no; anything else is no', () => {
  const task = require('../src/powershell').taskById('user-pwreset');
  assert.deepEqual(cleanValues(task, { mailbox: 'a@b.com', mustChange: true, revoke: 'maybe' }), { mailbox: 'a@b.com', mustChange: 'yes', revoke: 'no' });
});

test('Exchange jobs check organisation customisation first, asking before turning it on', () => {
  const ps = require('../src/powershell');
  const conn = { upn: 'a@contoso.com', tenant: 'contoso.com' };
  const change = ps.buildScript({ tenantName: 'C', conn, taskId: 'org-audit', values: {} });
  assert.match(change, /function Confirm-THCustomization/);
  assert.match(change, /Confirm-THCustomization \$true/);
  assert.ok(change.indexOf('Confirm-THCustomization $true') < change.indexOf('Set-AdminAuditLogConfig'), 'before the job');
  const look = ps.buildScript({ tenantName: 'C', conn, taskId: 'mbx-rules', values: { mailbox: 'sam@contoso.com' } });
  assert.match(look, /Confirm-THCustomization \$false/);
  assert.doesNotMatch(ps.buildScript({ tenantName: 'C', conn, taskId: 'org-customise', values: {} }), /Confirm-THCustomization \$/);
  assert.doesNotMatch(ps.buildScript({ tenantName: 'C', conn, taskId: 'user-stale', values: { days: '90' } }), /Confirm-THCustomization/, 'Graph only');
  const manual = ps.buildScript({ tenantName: 'C', conn, services: ['exchange'] });
  assert.match(manual, /Confirm-THCustomization \$true/);
  const many = ps.buildBulkScript({ targets: [{ tenantName: 'A', conn }, { tenantName: 'B', conn }], taskId: 'org-mbxaudit', values: {} });
  assert.equal((many.match(/Confirm-THCustomization \$true/g) || []).length, 2);
});

test('jobs write what they did to a log file, for Activity', () => {
  const ps = require('../src/powershell');
  const conn = { upn: 'a@contoso.com', tenant: 'contoso.com' };
  const sc = ps.buildScript({ tenantName: "O'Brien Ltd", conn, taskId: 'org-smtpauth', values: { state: 'off' }, logFile: 'C:\\Users\\me\\AppData\\Roaming\\TenantHop\\ps-log\\ab.jsonl' });
  assert.match(sc, /\$global:THLogFile = 'C:\\Users\\me\\AppData\\Roaming\\TenantHop\\ps-log\\ab.jsonl'/);
  assert.match(sc, /Write-THLog 'start'/);
  assert.match(sc, /Write-THLog 'done'/);
  assert.match(sc, /Write-THLog 'skipped'/);
  assert.match(sc, /Write-THLog 'failed'/);
  // Without a log file it does nothing (copy script).
  assert.match(ps.buildScript({ tenantName: 'C', conn, taskId: 'org-smtpauth', values: { state: 'off' } }), /\$global:THLogFile = ''/);
  // Steps log each change.
  assert.match(ps.buildScript({ tenantName: 'C', conn, taskId: 'user-leaver', values: { mailbox: 'sam@contoso.com' } }), /Write-THLog 'skipped' \$Title/);
  // Several tenants: each tenant's lines are numbered.
  const many = ps.buildBulkScript({ targets: [{ tenantName: 'A', conn }, { tenantName: 'B', conn }], taskId: 'org-mbxaudit', values: {}, logFile: 'x.jsonl' });
  assert.match(many, /\$global:THLogT = 1/);
});

test('PowerShell: signed in by TenantHop, no Windows account broker, and the tenant checked', () => {
  const ps = require('../src/powershell');
  const conn = { upn: 'admin@contoso.com', tenant: 'contoso.com', tid: '9f3c2a1e-77b0-4c1d-8a52-1e0f4d7b0a11', initial: 'contoso.onmicrosoft.com', env: 'TH_0' };
  const s = ps.buildScript({ tenantName: 'Contoso', conn, services: ['exchange', 'graph', 'compliance'] });
  assert.ok(s.includes("if ($env:TH_0_EXO -and (Get-Command Connect-ExchangeOnline).Parameters.ContainsKey('AccessToken')) {"), 'an older Exchange module signs in itself');
  assert.ok(s.includes('$THt = $env:TH_0_EXO; Remove-Item Env:\\TH_0_EXO'), 'read once and removed');
  assert.ok(s.includes("Connect-ExchangeOnline -AccessToken $THt -Organization 'contoso.onmicrosoft.com'"));
  assert.match(s, /Connect-MgGraph -AccessToken \(ConvertTo-SecureString \$THt -AsPlainText -Force\)/);
  assert.match(s, /Set-MgGraphOption -EnableLoginByWAM \$false/, 'no Windows broker when PowerShell signs in itself');
  assert.match(s, /Connect-IPPSSession @THp/);
  assert.equal((s.match(/Test-THTenant '(exchange|graph|compliance)' '9f3c2a1e-77b0-4c1d-8a52-1e0f4d7b0a11'/g) || []).length, 3, 'each connection checked against the tenant');
  assert.match(s, /Signed in by TenantHop as admin@contoso\.com/);
  assert.doesNotMatch(s, /eyJ/, 'no access key in the script itself');
  // Without TenantHop's sign-in, PowerShell signs in itself, still without the broker.
  const own = ps.buildScript({ tenantName: 'Contoso', conn: { upn: 'admin@contoso.com', tenant: 'contoso.com' }, services: ['exchange'] });
  assert.doesNotMatch(own, /AccessToken/);
  assert.match(own, /DisableWAM/);
});

test('review fixes: consent keeps other policies, stale counts background sign-ins, leaver warns before deleting a mailbox, expired sign-ins fall back', () => {
  const conn = { upn: 'admin@contoso.com', tenant: 'contoso.onmicrosoft.com', tid: '00000000-0000-0000-0000-000000000001', initial: 'contoso.onmicrosoft.com', env: 'TH_0' };
  const consent = buildScript({ tenantName: 'Contoso', conn, taskId: 'org-appconsent', values: { state: 'none' } });
  assert.ok(consent.includes("Where-Object { $_ -notlike 'ManagePermissionGrantsForSelf.*' }"));
  assert.ok(consent.includes('PermissionGrantPoliciesAssigned = @($keep) + @($p)'));
  const stale = buildScript({ tenantName: 'Contoso', conn, taskId: 'user-stale', values: { days: '90' } });
  assert.ok(stale.includes('LastNonInteractiveSignInDateTime'));
  const leaver = buildScript({ tenantName: 'Contoso', conn, taskId: 'user-leaver', values: { mailbox: 'sam@contoso.com' } });
  assert.ok(leaver.includes("RecipientTypeDetails -ne 'SharedMailbox'"));
  assert.ok(leaver.includes('AssignedByGroup'));
  assert.ok(consent.includes('function Test-THToken'));
  assert.ok(consent.includes('-not (Test-THToken $env:TH_0_GRAPH)'));
});
