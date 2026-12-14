// Fake window.tenanthop for the screen checks (test/ui/smoke.js): sample tenants and reports,
// so every page can be drawn in a plain browser without Electron or Microsoft.
(() => {
  const DAY = 864e5, now = Date.now();
  const tenants = [
    { id: 't1', name: 'Contoso Ltd', domain: 'contoso.com', otherDomains: ['contoso.co.uk'], email: 'admin@contoso.com', hasPassword: true, tags: ['Retail'], notes: '', startUrl: '', tenantId: '9f3c2a1e-77b0-4c1d-8a52-1e0f4d7b0a11', favourite: true, lastUsedAt: now - 3600e3,
      accounts: [
        { id: 'a1', label: 'Global admin', email: 'admin@contoso.com', method: 'password', hasPassword: true, pwSince: now - 140 * DAY, pwExact: true },
        { id: 'a2', label: 'Break-glass', email: 'bg@contoso.onmicrosoft.com', method: 'passkey', hasPassword: true, pwSince: now - 400 * DAY, pwExact: false },
        { id: 'a3', label: 'Shared mailbox', email: 'info@contoso.com', method: 'password', hasPassword: true, pwSince: now - 10 * DAY, pwExact: true },
      ] },
    { id: 't2', accepted: { smtpAuth: { note: 'Scanner in reception sends with SMTP AUTH', at: now } }, name: 'Fabrikam', domain: 'fabrikam.com', otherDomains: [], email: 'it@fabrikam.com', hasPassword: true, tags: ['Priority'], notes: 'Call Sam first', startUrl: '', tenantId: '', favourite: false, lastUsedAt: now - 5 * DAY,
      accounts: [{ id: 'b1', label: '', email: 'it@fabrikam.com', method: 'password', hasPassword: true, pwSince: now - 30 * DAY, pwExact: true }] },
    { id: 't3', name: 'Northwind Traders', domain: 'northwind.com', otherDomains: [], email: 'admin@northwind.com', hasPassword: false, tags: [], notes: '', startUrl: '', tenantId: '', favourite: false, lastUsedAt: null,
      accounts: [{ id: 'c1', label: '', email: 'admin@northwind.com', method: 'passkey', hasPassword: false, pwSince: null }] },
  ];
  // EXTRA_TENANTS
  ['Adventure Works','Alpine Ski House','Blue Yonder Airlines','Coho Winery','Fourth Coffee','Graphic Design Institute','Litware Inc','Margie\'s Travel','Proseware','Tailspin Toys','Wide World Importers','Woodgrove Bank'].forEach((n, i) => {
    const d = n.toLowerCase().replace(/[^a-z]/g, '') + '.com';
    tenants.push({ id: 'x' + i, name: n, domain: d, otherDomains: [], email: 'admin@' + d, hasPassword: true, tags: i % 3 ? ['Retail'] : ['Priority'], notes: '', startUrl: '', tenantId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeee' + (i % 11), favourite: i === 2, lastUsedAt: i % 4 ? now - i * DAY : null,
      accounts: [{ id: 'xa' + i, label: '', email: 'admin@' + d, method: 'password', hasPassword: true, pwSince: now - (i * 15) * DAY, pwExact: true }] });
  });
  // SHARED_MSP: two clients signed in with the same MSP account, no domain saved
  ['Client One', 'Client Two'].forEach((n, i) => tenants.push({ id: 'm' + i, name: n, domain: '', otherDomains: [], email: 'me@ourmsp.com', hasPassword: true, tags: [], notes: '', startUrl: '', tenantId: '', favourite: false, lastUsedAt: null, accounts: [{ id: 'ma' + i, label: '', email: 'me@ourmsp.com', method: 'password', hasPassword: true, pwSince: now, pwExact: true }] }));
  const reports = [
    { id: 'r1', tenantId: 't1', tenantName: 'Contoso Ltd', createdAt: now - 2 * DAY, summary: { users: 42, mailboxes: 40, issues: 3, score: { current: 35.5, max: 100, pct: 36 }, renewal: { at: now + 20 * DAY, name: 'Business Premium' }, trial: { at: now + 6 * DAY, name: 'Teams Premium', trial: true }, expired: [], mail: { domains: 2, fix: 1, warn: 1, ok: 0, error: 0, fixDomains: ['contoso.co.uk'] } } },
    { id: 'r2', tenantId: 't2', tenantName: 'Fabrikam', createdAt: now - 45 * DAY, summary: { users: 9, mailboxes: 9, issues: 0, score: { current: 71, max: 100, pct: 71 }, renewal: null, trial: null, expired: [], mail: { domains: 1, fix: 0, warn: 0, ok: 1, error: 0, fixDomains: [] } } },
  ];
  const B = (o) => [['compromised','No signs of a compromised account'],['alerts','No open high or medium alerts'],['mfa','MFA required'],['adminMfa','Admins have MFA'],['legacy','Old sign-in methods blocked'],['admins','Global admins (2 to 4)'],['adminsSeparate','Admin accounts not used for email'],['staleUsers','No unused accounts'],['staleGuests','No unused guests'],['appConsent',"Users can't approve risky apps"],['guestInvites',"Guests can't invite guests"],['smtpAuth','SMTP AUTH off'],['mail','SPF, DKIM and DMARC'],['dmarc','DMARC enforced'],['forwarding','No forwarding outside'],['audit','Mailbox auditing on'],['unifiedAudit','Audit log on'],['licences','No licences on blocked users'],['score','Secure Score 60% or more']].map(([id,label]) => ({ id, label, status: 'ok', detail: 'Fine.', ...(o[id] || {}) }));
  const hist = (from, to) => Array.from({ length: 13 }, (_, i) => [now - (90 - i * 7) * DAY, Math.round((from + (to - from) * (i / 12) + (i % 3) - 1) * 10) / 10]);
  reports[0].summary = { ...reports[0].summary, baseline: B({ mfa: { status: 'bad', detail: 'Security defaults are off and no Conditional Access policy is on, so nothing requires MFA.' }, adminMfa: { status: 'bad', detail: 'No MFA method: Sam Hill.' }, smtpAuth: { status: 'warn', detail: 'On for every mailbox without its own setting.', fix: { task: 'org-smtpauth', values: { state: 'off' } } }, staleGuests: { status: 'warn', detail: '4 guests not signed in for 90 days: Pat, Lee, Sam, Jo.', fix: { task: 'user-staleguests', values: { days: '90' } } }, appConsent: { status: 'warn', detail: 'Users can give any app access to their mail and files.', fix: { task: 'org-appconsent', values: { state: 'low' } } }, dmarc: { status: 'warn', detail: 'Only watching (p=none): contoso.com.' }, unifiedAudit: { status: 'unknown', detail: "The report couldn't read the audit log setting." }, compromised: { status: 'bad', detail: 'Possibly compromised: Sam Hill (3 serious signs). See the Threats tab.' }, alerts: { status: 'warn', detail: '1 medium alert open: Suspicious inbox manipulation rule.' }, forwarding: { status: 'bad', detail: 'Forwarding outside: Sam → sam@gmail.com.', fix: { task: 'mbx-rules', values: { mailbox: 'sam@contoso.com' } } }, licences: { status: 'warn', detail: '2 blocked: Old Account, Temp.' }, score: { status: 'bad', detail: '36%.' }, legacy: { status: 'warn', detail: 'No policy looks like it blocks old sign-in methods.' } }),
    licenceUse: [{ name: 'Microsoft 365 Business Premium', total: 45, used: 40, spare: 5, blocked: 2 }, { name: 'Microsoft 365 Business Basic Grant for Nonprofits', total: 300, used: 12, spare: 288, blocked: 1, nonprofit: true }, { name: 'Microsoft Power Automate Free', total: 10000, used: 3, spare: 9997, blocked: 0, free: true }, { name: 'Exchange Online (Plan 1)', total: 10, used: 10, spare: 0, blocked: 0 }],
    threats: { accounts: [{ name: 'Sam Hill', upn: 'sam@contoso.com', level: 'flag', signs: ['Inbox rule ".." sends mail to collect@freemail.example, outside the company', 'Signed in from Lagos, NG, where the company doesn\'t normally sign in (2 Dec, once)', 'Microsoft rates the user\'s risk high (1 Dec)'] }, { name: 'Pat Lee', upn: 'pat@contoso.com', level: 'check', signs: ['Signed in from Madrid, ES, where the company doesn\'t normally sign in (30 Nov, 4 times)'] }], alerts: [{ title: 'Suspicious inbox manipulation rule', severity: 'medium', created: now - 2 * DAY, users: ['sam@contoso.com'] }], alertCount: 1 },
    scoreHistory: hist(28, 36), changes: 6, changesSince: now - 9 * DAY,
    urgent: ['New Global Administrator: Ana Ruiz', 'Sam now forwards mail outside, to sam@gmail.com'], renewals: [{ name: 'Teams Premium', at: now + 6 * DAY, trial: true, total: 25 }, { name: 'Microsoft 365 Business Premium', at: now + 20 * DAY, total: 40, autoRenew: true, billedTo: 'Contoso billing' }, { name: 'Microsoft 365 Business Premium', at: now + 27 * DAY, total: 5, autoRenew: false, billedTo: 'Contoso billing' }, { name: 'Office 365 E3', at: now + 21 * DAY, total: 2, state: 'expired' }, { name: 'Exchange Online (Plan 1)', at: now - 12 * DAY, total: 3, autoRenew: true, billedTo: 'Contoso billing' }, { name: 'Visio Plan 2', at: now - 40 * DAY, total: 1, autoRenew: false }], comingUp: [
        { kind: 'card', at: now + 40 * DAY, card: 'Visa ending 4242', before: { name: 'Microsoft 365 Business Premium', at: now + 52 * DAY }, text: 'Visa ending 4242 expires 01/2027, before Microsoft 365 Business Premium renews' },
        { kind: 'app', at: now + 12 * DAY, text: 'Scan to email: its secret runs out' },
        { kind: 'domain', at: now + 33 * DAY, text: 'contoso.co.uk has to be renewed with Tucows' },
        { kind: 'seats', at: now + 9 * DAY, licence: 'Microsoft 365 Business Premium', spare: 3, seats: 12, text: '3 unused Microsoft 365 Business Premium seats: lower the number before it renews' },
        { kind: 'seats', at: now + 11 * DAY, licence: 'Microsoft 365 Business Standard', spare: 5, seats: 20, lowered: 5, renewSeats: 15, text: 'Microsoft 365 Business Standard is lowered for renewal: 5 seats fewer, so the 5 unused go when it renews' },
      ], billing: { read: true, why: '', active: 6, profiles: [{ name: 'Contoso billing', billTo: 'Contoso Ltd', email: 'accounts@contoso.example', cards: [{ brand: 'Visa', kind: 'CreditCard', last4: '4242', expires: '03/2028' }] }], autoRenewOff: [{ name: 'Microsoft 365 Business Premium', at: now + 27 * DAY, seats: 5 }] }, mailboxFull: [{ name: 'Accounts', address: 'accounts@contoso.com', type: 'Shared', size: 47.6 * 1024 ** 3, quota: 50 * 1024 ** 3, pct: 95 }, { name: 'Amy Lee', address: 'amy@contoso.com', type: 'User', size: 42 * 1024 ** 3, quota: 50 * 1024 ** 3, pct: 84 }], changeGroups: [{ title: 'New users', n: 2, items: ['Ben Hall – ben@contoso.com', 'Ana Ruiz – ana@contoso.com'] }, { title: 'Blocked from signing in', n: 1, items: ['Old Account'] }, { title: 'Mail forwarding', n: 1, items: ['Sam now forwards to sam@gmail.com'] }, { title: 'New admin roles', n: 2, items: ['Ben Hall – Exchange Administrator', 'Ana Ruiz – Helpdesk Administrator'] }] };
  reports[1].summary = { ...reports[1].summary, baseline: B({ admins: { status: 'warn', detail: '1 Global Administrator. A second (break-glass) account avoids being locked out.' }, audit: { status: 'unknown', detail: "The report couldn't read Exchange settings." }, smtpAuth: { status: 'warn', detail: 'On for every mailbox without its own setting.', fix: { task: 'org-smtpauth', values: { state: 'off' } } } }), renewals: [{ name: 'Microsoft 365 Business Standard', at: now + 70 * DAY, total: 12 }], licenceUse: [{ name: 'Microsoft 365 Business Standard', total: 12, used: 9, spare: 3, blocked: 0 }], scoreHistory: hist(65, 71) };
  ['x0','x1','x4'].forEach((tid, i) => reports.push({ id: 'rx' + i, tenantId: tid, tenantName: tenants.find((t) => t.id === tid).name, createdAt: now - (i === 2 ? 45 : i + 1) * DAY, summary: { users: 12 + i, mailboxes: 10, issues: i, score: { current: 50 + i * 9, max: 100, pct: 50 + i * 9 }, baseline: B(i === 1 ? {} : { audit: { status: 'bad', detail: 'Mailbox auditing is turned off for the organisation.', fix: { task: 'org-mbxaudit', values: {} } }, admins: { status: 'warn', detail: '6 Global Administrators.' } }), licenceUse: [], scoreHistory: hist(40 + i * 9, 50 + i * 9), changes: 0, changesSince: now - 8 * DAY, changeGroups: [] } }));
  reports[0].summary.licenceSubs = [{ name: 'Microsoft 365 Business Premium', subs: [
    { seats: 2, next: now + 19 * DAY, created: now - 406 * DAY }, { seats: 1, next: now + 79 * DAY, created: now - 650 * DAY },
    { seats: 12, next: now + 123 * DAY, created: now - 606 * DAY }, { seats: 3, next: now + 123 * DAY, created: now - 606 * DAY },
    { seats: 1, next: now + 141 * DAY, created: now - 223 * DAY }] }];
  reports.push({ ...reports[0], id: 'r1old', createdAt: reports[0].createdAt - 30 * DAY, summary: { ...reports[0].summary, urgent: [] } });
  // Earlier Contoso reports, for Licences over time: seats bought ahead of use, then left spare.
  [[150, 40, 38], [120, 40, 39], [90, 45, 41], [60, 45, 42], [32, 45, 40]].forEach(([days, total, used], i) =>
    reports.push({ ...reports[0], id: `r1h${i}`, createdAt: now - days * DAY, summary: { ...reports[0].summary, urgent: [], licenceUse: [{ name: 'Microsoft 365 Business Premium', total, used, spare: total - used, blocked: 0 }, { name: 'Exchange Online (Plan 1)', total: i < 2 ? 8 : 10, used: i < 2 ? 8 : 9 + (i > 3 ? 1 : 0), spare: 0, blocked: 0 }] } })
  );
  reports.sort((x, y) => y.createdAt - x.createdAt);
  const listeners = {};
  window.__stub = { tabs: [], activeTabId: null, fire: (ev, p) => (listeners[ev] || []).forEach((f) => f(p)), calls: [] };
  const handlers = {
    'app:state': () => ({ stage: 'ready', needsPassword: false, osProtection: true, platform: 'win32', version: '1.5.0', theme: window.__theme || 'light', autoLockMinutes: 15, idleCloseHours: 4, checkUpdates: true, reportKeep: 0, checkWhy: window.__TH_WHY__, passwordDays: 90, weekly: { day: new Date().getDay(), mode: 'remind', folder: 'C:\\Users\\me\\Documents\\Weekly reports' }, licencePrices: { 'Microsoft 365 Business Premium': 18.1, 'Microsoft 365 Business Standard': 123.6 }, licencePeriods: { 'Microsoft 365 Business Standard': 'year' }, currency: '£', brand: { name: 'Northside IT', logo: '' }, update: null, lastUpdateCheck: null, whatsNew: null, backupDir: 'C:\\TenantHop Backups', dataDir: 'C:\\Users\\me\\AppData\\Roaming\\TenantHop' }),
    'app:dataCheck': () => ({ at: Date.now(), level: 'warn', items: [{ what: 'Tenants', level: 'ok', text: '17 tenants and 23 saved logins open.' }, { what: 'Reports', level: 'ok', text: "52 saved reports found, and each tenant's newest one opens." }, { what: 'Backups', level: 'warn', text: 'The newest backup, from 20 Nov 2026, opens. It is over two weeks old: make a new one in Settings, Backups.' }] }),
    'app:changelog': () => [{ version: '1.5.0', changes: ['Renewals and billing in one tab.', 'Ctrl+K finds pages and settings.'] }, { version: '1.4.0', changes: ['Clearer tooltips.'] }],
    'tenants:list': () => ({ active: tenants, deleted: [{ id: 't9', name: 'Old Client Ltd', domain: 'oldclient.com', deletedAt: now - 3 * DAY, purgeAt: now + 27 * DAY }] }),
    'tenants:get': (id) => { const t = tenants.find((x) => x.id === id); return { ...t, password: 'x', accounts: t.accounts.map((a) => ({ ...a, password: a.hasPassword ? 'secret' : '' })) }; },
    'reports:list': () => reports,
    'reports:running': () => [],
    'portals:list': () => [ ['m365','Microsoft 365'],['exchange','Exchange'],['entra','Entra'],['intune','Intune'],['defender','Defender'],['purview','Purview'],['teams','Teams'],['sharepoint','SharePoint'],['azure','Azure'] ].map(([key, short]) => ({ key, short, label: short, words: [key] })),
    'reports:search': (q) => [
      { kind: 'User', name: 'Ben Hall', address: 'ben@contoso.com', id: '9f3c2a1e-77b0-4c1d-8a52-1e0f4d7b0a11', reportId: 'r1', tenantId: 't1', tenantName: 'Contoso Ltd', createdAt: now - 2 * DAY },
      { kind: 'Shared mailbox', name: 'Bennett Accounts', address: 'accounts@fabrikam.com', reportId: 'r2', tenantId: 't2', tenantName: 'Fabrikam', createdAt: now - 45 * DAY },
    ].filter((h) => (h.name + h.address).toLowerCase().includes(String(q).toLowerCase())),
    'tenants:lookup': (q) => (String(q).includes('northwind') ? { found: false, domain: 'northwind.com' } : { found: true, tenantId: '11111111-2222-3333-4444-555555555555', domain: String(q).split('@').pop() }),
    'ps:menu': () => JSON.parse(JSON.stringify(window.__TH_PSMENU__)),
    'ps:open': () => ({ exe: 'pwsh.exe', copied: true }),
    'backups:list': () => ({ dir: 'C:\\TenantHop Backups', copyDir: 'C:\\Users\\me\\OneDrive\\TenantHop', reports: 42, items: [{ file: 'TenantHop-backup-2026-12-07_090000.thbak', created: now - 3 * DAY, reason: 'weekly' }] }),
    'backups:inspect': () => ({ created: now - 3 * DAY, tenants: 17, bin: 1, missingTenants: ['Fabrikam'], accepted: 4, activity: 120, reports: 42, missingReports: 3, settings: true }),
    'backups:restoreParts': () => ({ tenants: 1, reports: 3, activity: 0, settings: false, state: window.__TH_APP_STATE__ }),
    'activity:list': () => [
      { id: 'act1', tenantId: 't1', name: 'Contoso Ltd (PowerShell: Leaver)', start: now - 3600e3, end: now - 3300e3, durationMs: 300e3, log: [
        { at: now - 3600e3, kind: 'start', text: 'Leaver' },
        { at: now - 3550e3, kind: 'done', text: 'Convert to a shared mailbox' },
        { at: now - 3500e3, kind: 'skipped', text: 'Set an out-of-office reply' },
        { at: now - 3450e3, kind: 'failed', text: "Remove from groups (Couldn't find group 'Sales')" },
        { at: now - 3300e3, kind: 'finished', text: 'Leaver' },
      ] },
      { id: 'act2', tenantId: 't2', name: 'Fabrikam', start: now - 7200e3, end: now - 5400e3, durationMs: 1800e3 },
    ],
    'pagecache:stats': () => ({ files: 412, bytes: 87 * 1048576, hits: 1204, misses: 37 }),
    'pagecache:clear': () => true,
    'settings:pageCache': (on) => on,
    'settings:textSize': (z) => z,
    'mail:check': () => JSON.parse(JSON.stringify(window.__TH_MAIL__)),
    'mail:pdf': (c) => (c && Array.isArray(c.results) && c.results.length ? 'C:\\Users\\me\\Documents\\DNS changes.pdf' : null),
    'mail:tenantDomains': () => ({ domains: ['contoso.com', 'contoso.co.uk'], dkim: [], reportAt: now - 2 * DAY, name: 'Contoso Ltd' }),
    'reports:compare': () => ({ since: now - 30 * DAY, until: now, groups: [{ title: 'Security checks fixed', items: ['Audit log on: was needs fixing, now fine'] }], count: 1 }),
  };
  const api = new Proxy({}, {
    get(_t, name) {
      if (name === 'on') return (ev, fn) => ((listeners[ev] = listeners[ev] || []).push(fn), () => {});
      return async (arg) => { window.__stub.calls.push([name, arg]); const h = handlers[name]; return { ok: true, data: h ? h(arg) : null }; };
    },
  });
  window.tenanthop = api;
})();
