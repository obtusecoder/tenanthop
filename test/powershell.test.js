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
  assert.match(s, /Connect-ExchangeOnline -UserPrincipalName 'admin@contoso\.com' -ShowBanner:\$false\n/);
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
  assert.match(s, /Connect-ExchangeOnline -UserPrincipalName 'me@ourmsp\.com' -ShowBanner:\$false -DelegatedOrganization 'contoso\.onmicrosoft\.com'/);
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

test('every job builds, and fits on a Windows command line', () => {
  for (const t of TASKS) {
    const values = Object.fromEntries(t.inputs.map((i) => [i.name, i.kind === 'choice' ? i.options[0][0] : 'someone@contoso.com']));
    const s = buildScript({ tenantName: 'A tenant with a long name Ltd', conn, taskId: t.id, values });
    assert.ok(encode(s).length < 30000, `${t.id}: ${encode(s).length}`);
  }
  const all = buildScript({ tenantName: 'A tenant with a long name Ltd', conn, services: Object.keys(require('../src/powershell').SERVICES) });
  assert.ok(encode(all).length < 30000);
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
