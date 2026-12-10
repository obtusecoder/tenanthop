'use strict';
// Gathers everything the tenant report shows. Every part is collected on its own,
// so if one part isn't available (no licence for it, no Exchange, a permission
// missing) the rest of the report still works and that part says why.

const { mapLimit } = require('./api');
const { skuName, isFreeSku, isNonprofit } = require('./skus');
const { checkDomain } = require('../mailcheck');

const MAX_MAILBOX_STATS = 2000;
const MAX_GROUP_COUNTS = 5000;
const STALE_DAYS = 90;
const DAY = 864e5;

const GRAPH_METHODS = {
  microsoftAuthenticatorAuthenticationMethod: 'Authenticator app',
  phoneAuthenticationMethod: 'Phone',
  fido2AuthenticationMethod: 'Passkey',
  softwareOathAuthenticationMethod: 'Authenticator code',
  hardwareOathAuthenticationMethod: 'Hardware token',
  windowsHelloForBusinessAuthenticationMethod: 'Windows Hello',
  temporaryAccessPassAuthenticationMethod: 'Temporary Access Pass',
  platformCredentialAuthenticationMethod: 'Platform sign-in',
  qrCodePinAuthenticationMethod: 'QR code',
  emailAuthenticationMethod: 'Email (password reset only)',
};
const REG_METHODS = {
  microsoftAuthenticatorPush: 'Authenticator app',
  microsoftAuthenticatorPasswordless: 'Authenticator (passwordless)',
  softwareOneTimePasscode: 'Authenticator code',
  hardwareOneTimePasscode: 'Hardware token',
  mobilePhone: 'Phone',
  alternateMobilePhone: 'Phone',
  officePhone: 'Office phone',
  fido2: 'Passkey',
  passKeyDeviceBound: 'Passkey',
  passKeyDeviceBoundAuthenticator: 'Passkey (Authenticator)',
  passKeyDeviceBoundWindowsHello: 'Passkey (Windows Hello)',
  windowsHelloForBusiness: 'Windows Hello',
  macOsSecureEnclaveKey: 'Platform sign-in',
  temporaryAccessPass: 'Temporary Access Pass',
  email: 'Email (password reset only)',
  securityQuestion: 'Security questions (password reset only)',
  appPassword: 'App password',
};
const NOT_MFA = new Set(['Email (password reset only)', 'Security questions (password reset only)', 'App password', 'Temporary Access Pass']);

function uniq(list) {
  return [...new Set(list.filter(Boolean))];
}

// Exchange returns dates as ISO text or "/Date(1700000000000)/".
function toMs(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return v;
  const m = /\/Date\((-?\d+)/.exec(String(v));
  if (m) return Number(m[1]);
  const t = Date.parse(v);
  return Number.isFinite(t) && t > 0 ? t : null;
}

// "1.234 GB (1,325,000,000 bytes)" -> 1325000000
function toBytes(v) {
  if (v == null) return null;
  if (typeof v === 'number') return v;
  if (typeof v === 'object' && v.Value != null) return toBytes(v.Value);
  const m = /\(([\d,]+) bytes\)/.exec(String(v));
  if (m) return Number(m[1].replace(/,/g, ''));
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

// Microsoft's Secure Score texts come as small pieces of HTML: keep the words, lines and list points.
function plainText(html, max = 2000) {
  const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
  return String(html || '')
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\s*li[^>]*>/gi, '\n• ')
    .replace(/<\/\s*(p|div|li|ol|ul|h\d)\s*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#39|[a-z]+);/gi, (m, e) => ENT[e.toLowerCase()] ?? m)
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\n+•/g, '\n•') // list points on consecutive lines
    .trim()
    .slice(0, max);
}

const asList = (v) => (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]);

// Why a part is missing: 'licence' (the tenant doesn't have it), 'permission'
// (the account can't read it), 'error' (Microsoft failed) or 'info' (shown, but trimmed).
function errorKind(e, key) {
  if (e && e.code === 'NOT_RECORDED') return 'info';
  const status = e && e.status;
  const code = (e && e.code) || '';
  const msg = String((e && e.message) || '');
  if (/premium|P1|P2|license|licence/i.test(msg) || code === 'Authentication_RequestFromNonPremiumTenantOrB2CTenant') return 'licence';
  if (key === 'intune' && (status === 400 || /not applicable|not.*licensed/i.test(msg))) return 'licence';
  if (key === 'secureScore' && status === 404) return 'none';
  if (status === 403 || code === 'Authorization_RequestDenied' || /forbidden|access is denied|denied/i.test(msg)) return 'permission';
  return 'error';
}

function friendlyError(e) {
  if (e && e.code === 'NOT_RECORDED') return 'Added to TenantHop after this report was made: run the report again to include it.';
  const status = e && e.status;
  const code = (e && e.code) || '';
  const msg = String((e && e.message) || '');
  if (/premium|P1|P2|license|licence/i.test(msg) || code === 'Authentication_RequestFromNonPremiumTenantOrB2CTenant') {
    return 'Needs a Microsoft Entra ID P1 or P2 licence in this tenant.';
  }
  if (status === 403 || code === 'Authorization_RequestDenied' || /forbidden|access is denied|denied/i.test(msg)) {
    return 'The signed-in account is not allowed to read this.';
  }
  if (status === 0) return 'Could not reach Microsoft.';
  if (/not.*(found|licensed|enabled)|no.*subscription|intune/i.test(msg) && status === 400) return 'Not set up in this tenant.';
  return msg ? `Microsoft replied: ${msg.slice(0, 160)}` : `Microsoft replied with an error (${status || 'unknown'}).`;
}

/**
 * @param {{graph, exchange}} clients  exchange may be null (no Exchange sign-in)
 * @param {{onProgress?, now?, exchangeError?}} opts
 */
async function collect({ graph, exchange, dns = null, billing = null, rdap = null }, { onProgress = () => {}, now = Date.now(), exchangeError = null, billingError = null, tenantId = '' } = {}) {
  const data = {
    generatedAt: now,
    org: null,
    domains: [],
    users: [],
    licences: [],
    roles: [],
    groups: [],
    devices: [],
    managedDevices: [],
    security: { securityDefaults: null, caPolicies: null },
    secureScore: null, // { current, max, average, at, actions: [...] }
    mailboxes: [],
    contacts: [],
    mailUsers: [],
    mobileDevices: [],
    transportRules: [],
    inboundConnectors: [],
    outboundConnectors: [],
    dkim: [],
    mailChecks: [], // SPF / DMARC / DKIM / MX per mail domain, from public DNS
    mailSettings: null,
    recentMail: [],
    billing: null, // { accounts, profiles, subs, why } from Microsoft's billing API
    appCreds: [], // apps that sign in with a secret or certificate, and when it runs out
    domainExpiry: [], // { domain, expires, registrar } from the public domain registries
    notes: {}, // section -> why it is missing or partial
    noteKinds: {}, // section -> 'licence' | 'permission' | 'error' | 'info'
  };
  const steps = [];
  const step = (key, label, fn) => steps.push({ key, label, fn });
  const note = (key, text, kind = 'error') => {
    if (data.notes[key]) return;
    data.notes[key] = text;
    data.noteKinds[key] = kind;
  };

  // ---------------------------------------------------------- Microsoft Graph
  step('org', 'Company details', async () => {
    const org = await graph.get('organization');
    const o = (org.value || [])[0] || {};
    data.org = {
      id: o.id || '',
      name: o.displayName || '',
      created: toMs(o.createdDateTime),
      country: o.countryLetterCode || '',
      address: [o.street, o.city, o.postalCode, o.state].filter(Boolean).join(', '),
      phone: (o.businessPhones || [])[0] || '',
      techContacts: o.technicalNotificationMails || [],
      dirSync: !!o.onPremisesSyncEnabled,
      lastDirSync: toMs(o.onPremisesLastSyncDateTime),
    };
    data.domains = (await graph.all('domains')).map((d) => ({
      name: d.id,
      isDefault: !!d.isDefault,
      isInitial: !!d.isInitial,
      verified: !!d.isVerified,
      type: d.authenticationType || '',
      services: d.supportedServices || [],
    }));
  });

  const skuById = new Map();
  step('licences', 'Licences', async () => {
    const skus = await graph.all('subscribedSkus');
    for (const s of skus) {
      skuById.set(s.skuId, s.skuPartNumber);
      const total = (s.prepaidUnits && s.prepaidUnits.enabled) || 0;
      const warning = (s.prepaidUnits && s.prepaidUnits.warning) || 0;
      const suspended = (s.prepaidUnits && s.prepaidUnits.suspended) || 0;
      if (s.appliesTo && s.appliesTo !== 'User' && !total && !s.consumedUnits) continue;
      data.licences.push({
        code: s.skuPartNumber,
        name: skuName(s.skuPartNumber),
        total,
        used: s.consumedUnits || 0,
        warning,
        suspended,
        free: isFreeSku(s.skuPartNumber, total),
        nonprofit: isNonprofit(s.skuPartNumber),
        status: s.capabilityStatus || '',
      });
    }
    data.licences.sort((a, b) => Number(a.free) - Number(b.free) || b.total - a.total);
  });

  // When each licence renews or ends, from the tenant's subscriptions.
  step('renewals', 'Licence renewal dates', async () => {
    const subs = await graph.all('directory/subscriptions');
    const bySku = new Map();
    for (const s of subs) {
      // Matched by the licence's code (or its ID, when the code is missing).
      const code = s.skuPartNumber || skuById.get(s.skuId) || '';
      const list = bySku.get(code) || [];
      list.push({
        status: String(s.status || '').replace(/^./, (c) => c.toUpperCase()),
        trial: !!s.isTrial,
        next: toMs(s.nextLifecycleDateTime),
        seats: Number(s.totalLicenses) || 0,
        created: toMs(s.createdDateTime),
        ids: [s.id, s.commerceSubscriptionId].filter(Boolean).map((x) => String(x).toLowerCase()),
      });
      bySku.set(code, list);
    }
    for (const l of data.licences) {
      const list = (bySku.get(l.code) || []).filter((x) => x.status !== 'Deleted');
      if (!list.length) continue;
      // Every subscription, for the report's list: often one per purchase, each with its own date.
      l.subs = list
        .map((x) => ({ seats: x.seats, created: x.created, next: x.next, trial: x.trial, status: x.status, ids: x.ids, ended: /^(Suspended|Deleted|LockedOut|Disabled|Expired)$/i.test(x.status) }))
        .sort((a, b) => Number(a.ended) - Number(b.ended) || (a.next || Infinity) - (b.next || Infinity));
      // A licence often has old subscriptions that ended (a previous term, a trial, one moved
      // from another supplier) next to the one in use. Microsoft keeps them, with the date they
      // will be deleted. Only those in use count; the old ones only when nothing else is left.
      // In use: anything not ended (Microsoft says Enabled or Warning; any other word it may
      // use for an active one counts too).
      const ENDED = /^(Suspended|Deleted|LockedOut|Disabled|Expired)$/i;
      let live = list.filter((x) => !ENDED.test(x.status));
      // Microsoft's own count of active seats is the final word: if it has some but every
      // subscription listed looks ended, take the ones not yet past their date as in use.
      if (!live.length && l.total > 0) live = list.filter((x) => x.next && x.next > now);
      if (!live.length && l.total > 0) {
        l.subStatus = 'Enabled';
        l.nextDate = null;
        l.oldSubs = list.length;
        l.suspended = 0;
        continue;
      }
      const use = live.length ? live : list;
      const dated = use.filter((x) => x.next).sort((a, b) => a.next - b.next);
      l.nextDate = dated.length ? dated[0].next : null; // the soonest one
      l.trial = use.some((x) => x.trial);
      l.subStatus = live.length
        ? live.some((x) => x.status === 'Warning' && x.seats > 0)
          ? 'Warning'
          : 'Enabled'
        : list.some((x) => /Expired|Suspended|LockedOut|Disabled/.test(x.status))
          ? 'Expired'
          : 'Enabled';
      l.oldSubs = list.length - live.length;
      // Microsoft adds up the seats of every subscription, so an old one that ended shows as
      // "suspended" seats even when the new one is paid for. Count only the ones in use.
      if (live.length) {
        l.oldSeats = list.filter((x) => !live.includes(x)).reduce((n, x) => n + x.seats, 0);
        l.warning = live.filter((x) => x.status === 'Warning').reduce((n, x) => n + x.seats, 0);
        l.suspended = 0;
      }
    }
  });

  step('users', 'Users', async () => {
    const users = await graph.all(
      'users?$top=999&$select=id,displayName,userPrincipalName,mail,accountEnabled,assignedLicenses,lastPasswordChangeDateTime,createdDateTime,userType,jobTitle,department,onPremisesSyncEnabled'
    );
    data.users = users.map((u) => ({
      id: u.id,
      name: u.displayName || u.userPrincipalName,
      upn: u.userPrincipalName || '',
      mail: u.mail || '',
      enabled: u.accountEnabled !== false,
      guest: u.userType === 'Guest',
      synced: !!u.onPremisesSyncEnabled,
      jobTitle: u.jobTitle || '',
      department: u.department || '',
      created: toMs(u.createdDateTime),
      passwordChanged: toMs(u.lastPasswordChangeDateTime),
      licences: (u.assignedLicenses || []).map((l) => skuName(skuById.get(l.skuId) || l.skuId)),
      lastSignIn: undefined, // filled in below if the tenant allows it
      mfa: null,
    }));
    data.users.sort((a, b) => a.name.localeCompare(b.name));
  });

  const userById = () => new Map(data.users.map((u) => [u.id, u]));

  step('signins', 'Last sign-ins', async () => {
    const rows = await graph.all('users?$top=999&$select=id,signInActivity');
    const map = userById();
    for (const r of rows) {
      const u = map.get(r.id);
      if (!u) continue;
      const a = r.signInActivity || {};
      const times = [a.lastSignInDateTime, a.lastNonInteractiveSignInDateTime, a.lastSuccessfulSignInDateTime].map(toMs).filter(Boolean);
      u.lastSignIn = times.length ? Math.max(...times) : null;
    }
  });

  step('roles', 'Admin roles', async () => {
    const roles = await graph.all('directoryRoles?$expand=members');
    data.roles = roles
      .map((r) => ({
        name: r.displayName,
        members: (r.members || []).map((m) => ({
          id: m.id,
          name: m.displayName || m.userPrincipalName || m.appDisplayName || m.id,
          upn: m.userPrincipalName || '',
          kind: /servicePrincipal/i.test(m['@odata.type'] || '') ? 'app' : /group/i.test(m['@odata.type'] || '') ? 'group' : 'user',
        })),
      }))
      .filter((r) => r.members.length)
      .sort((a, b) => (a.name === 'Global Administrator' ? -1 : b.name === 'Global Administrator' ? 1 : a.name.localeCompare(b.name)));
  });

  step('mfa', 'Sign-in methods', async () => {
    const map = userById();
    let viaReport = false;
    try {
      const rows = await graph.all('reports/authenticationMethods/userRegistrationDetails');
      for (const r of rows) {
        const u = map.get(r.id);
        if (!u) continue;
        const methods = uniq((r.methodsRegistered || []).map((m) => REG_METHODS[m] || m));
        u.mfa = { registered: !!(r.isMfaRegistered || r.isMfaCapable), methods };
      }
      viaReport = true;
    } catch {
      note('mfa', 'MFA methods are shown for admins only. Seeing them for everyone needs a Microsoft Entra ID P1 licence.', 'licence');
    }
    if (viaReport) return;
    // Without P1: ask for each admin's methods individually.
    const adminIds = uniq(data.roles.flatMap((r) => r.members.filter((m) => m.kind === 'user').map((m) => m.id)));
    let failed = 0;
    await mapLimit(adminIds, 5, async (id) => {
      const u = map.get(id);
      if (!u) return;
      try {
        const list = await graph.all(`users/${encodeURIComponent(id)}/authentication/methods`);
        const methods = uniq(list.map((m) => GRAPH_METHODS[String(m['@odata.type'] || '').split('.').pop()]));
        u.mfa = { registered: methods.some((m) => !NOT_MFA.has(m)), methods };
      } catch {
        failed++;
      }
    });
    if (failed && failed === adminIds.length) throw new Error('Could not read sign-in methods.');
  });

  step('groups', 'Groups', async () => {
    const groups = await graph.all('groups?$top=999&$select=id,displayName,groupTypes,mailEnabled,securityEnabled,mail,createdDateTime,membershipRule,visibility,onPremisesSyncEnabled');
    data.groups = groups.map((g) => {
      const unified = (g.groupTypes || []).includes('Unified');
      const type = unified ? 'Microsoft 365' : g.mailEnabled && g.securityEnabled ? 'Mail-enabled security' : g.mailEnabled ? 'Distribution list' : 'Security';
      return {
        id: g.id,
        name: g.displayName || '',
        type,
        mail: g.mail || '',
        dynamic: (g.groupTypes || []).includes('DynamicMembership'),
        synced: !!g.onPremisesSyncEnabled,
        visibility: g.visibility || '',
        created: toMs(g.createdDateTime),
        members: null,
      };
    });
    data.groups.sort((a, b) => a.name.localeCompare(b.name));
    const some = data.groups.slice(0, MAX_GROUP_COUNTS);
    const countOf = (r) => {
      const v = r && r.text != null ? r.text : r;
      if (typeof v === 'number') return v;
      let t = String(v == null ? '' : v).trim();
      if (!/^\d+$/.test(t)) {
        try {
          t = Buffer.from(t, 'base64').toString('utf8').trim(); // batch answers can be base64
        } catch {
          /* not a count */
        }
      }
      return /^\d+$/.test(t) ? Number(t) : null;
    };
    const one = async (g) => {
      try {
        g.members = countOf(await graph.get(`groups/${encodeURIComponent(g.id)}/members/$count`));
      } catch {
        /* count stays blank */
      }
    };
    // 20 at a time in one request each; any the batch couldn't answer are asked for one by one.
    const chunks = [];
    for (let i = 0; i < some.length; i += 20) chunks.push(some.slice(i, i + 20));
    await mapLimit(chunks, 3, async (chunk) => {
      let answers = null;
      if (typeof graph.batch === 'function') {
        try {
          answers = await graph.batch(chunk.map((g) => `groups/${encodeURIComponent(g.id)}/members/$count`));
        } catch {
          answers = null;
        }
      }
      const retry = [];
      chunk.forEach((g, i) => {
        const a = answers && answers[i];
        const n = a && a.status === 200 ? countOf(a.body) : null;
        if (n == null) retry.push(g);
        else g.members = n;
      });
      await mapLimit(retry, 4, one);
    });
    if (data.groups.length > MAX_GROUP_COUNTS) note('groups', `Member counts are shown for the first ${MAX_GROUP_COUNTS} groups.`, 'info');
  });

  step('devices', 'Devices', async () => {
    const list = await graph.all('devices?$top=999&$select=displayName,operatingSystem,operatingSystemVersion,trustType,isCompliant,isManaged,approximateLastSignInDateTime,accountEnabled,registrationDateTime');
    data.devices = list
      .map((d) => ({
        name: d.displayName || '',
        os: d.operatingSystem || '',
        osVersion: d.operatingSystemVersion || '',
        join: { AzureAd: 'Entra joined', ServerAd: 'Hybrid joined', Workplace: 'Registered' }[d.trustType] || d.trustType || '',
        compliant: d.isCompliant == null ? null : !!d.isCompliant,
        managed: !!d.isManaged,
        enabled: d.accountEnabled !== false,
        lastSeen: toMs(d.approximateLastSignInDateTime),
        registered: toMs(d.registrationDateTime),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  });

  step('intune', 'Intune devices', async () => {
    const list = await graph.all('deviceManagement/managedDevices?$top=999&$select=deviceName,userPrincipalName,operatingSystem,osVersion,complianceState,lastSyncDateTime,model,manufacturer,serialNumber');
    data.managedDevices = list
      .map((d) => ({
        name: d.deviceName || '',
        user: d.userPrincipalName || '',
        os: d.operatingSystem || '',
        osVersion: d.osVersion || '',
        compliance: d.complianceState || '',
        lastSync: toMs(d.lastSyncDateTime),
        model: [d.manufacturer, d.model].filter(Boolean).join(' '),
        serial: d.serialNumber || '',
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  });

  step('security', 'Security settings', async () => {
    const sd = await graph.get('policies/identitySecurityDefaultsEnforcementPolicy');
    data.security.securityDefaults = sd.isEnabled == null ? null : !!sd.isEnabled;
    try {
      const ca = await graph.all('identity/conditionalAccess/policies');
      data.security.caPolicies = ca.map((p) => ({
        name: p.displayName || '',
        state: { enabled: 'On', disabled: 'Off', enabledForReportingButNotEnforced: 'Report only' }[p.state] || p.state || '',
        modified: toMs(p.modifiedDateTime || p.createdDateTime),
      }));
    } catch (e) {
      data.security.caPolicies = null;
      note('ca', friendlyError(e), errorKind(e, 'ca'));
    }
    // Who can approve apps and invite guests (Policy.Read.All, already asked for).
    try {
      const ap = await graph.get('policies/authorizationPolicy');
      const pol = Array.isArray(ap.value) ? ap.value[0] || {} : ap;
      const grants = (pol.defaultUserRolePermissions && pol.defaultUserRolePermissions.permissionGrantPoliciesAssigned) || [];
      data.security.appConsent = grants.some((g) => /user-default-legacy/i.test(g)) ? 'all' : grants.some((g) => /ManagePermissionGrantsForSelf/i.test(g)) ? 'low' : 'none';
      data.security.guestInvites = pol.allowInvitesFrom || null;
    } catch {
      data.security.appConsent = null;
      data.security.guestInvites = null;
    }
  });

  step('secureScore', 'Secure Score', async () => {
    // Microsoft works the score out once a day and keeps the history. Take only this tenant's
    // (the one signed in to) and the newest of them, rather than trusting the order.
    // Up to 90 days, for the history chart.
    const page = await graph.get('security/secureScores?$top=90');
    const mine = (page.value || []).filter((x) => !tenantId || !x.azureTenantId || String(x.azureTenantId).toLowerCase() === String(tenantId).toLowerCase());
    const latest = mine.sort((a, b) => (toMs(b.createdDateTime) || 0) - (toMs(a.createdDateTime) || 0))[0];
    if (!latest) throw Object.assign(new Error('No Secure Score yet.'), { status: 404 });
    let profiles = [];
    try {
      profiles = await graph.all('security/secureScoreControlProfiles');
    } catch {
      /* the score still shows without the recommendations */
    }
    const byId = new Map(profiles.map((p) => [p.id, p]));
    const avg = (latest.averageComparativeScores || []).find((a) => a.basis === 'AllTenants');
    const actions = (latest.controlScores || [])
      .map((c) => {
        const p = byId.get(c.controlName) || {};
        const max = Number(p.maxScore) || 0;
        return {
          title: p.title || c.controlName,
          category: c.controlCategory || p.controlCategory || '',
          score: Number(c.score) || 0,
          max,
          gain: Math.max(0, max - (Number(c.score) || 0)),
          impact: p.userImpact || '', // Low / Moderate / High, or Unknown for many controls
          impactText: plainText(p.remediationImpact, 600), // what changes for users, in Microsoft's words
          steps: plainText(p.remediation, 2000), // how to do it
          cost: p.implementationCost || '',
          deprecated: !!p.deprecated,
        };
      })
      .filter((a) => a.gain > 0 && !a.deprecated)
      .sort((a, b) => b.gain - a.gain)
      .slice(0, 5);
    data.secureScore = {
      current: Number(latest.currentScore) || 0,
      max: Number(latest.maxScore) || 0,
      // Microsoft's average across all organisations, in points. It sometimes sends 0 when it has
      // no figure, so 0 means "not known".
      average: avg && Number(avg.averageScore) > 0 ? Number(avg.averageScore) : null,
      at: toMs(latest.createdDateTime),
      actions,
      // One point a day, oldest first: { at, pct }
      history: mine
        .filter((x) => Number(x.maxScore) > 0 && toMs(x.createdDateTime))
        .map((x) => ({ at: toMs(x.createdDateTime), pct: Math.round((Number(x.currentScore) / Number(x.maxScore)) * 1000) / 10 }))
        .sort((a, b) => a.at - b.at),
    };
  });

  // ---------------------------------------------------------- Exchange Online
  if (exchange) {
    step('mailboxes', 'Mailboxes', async () => {
      const list = await exchange.run(
        'Get-Mailbox',
        { ResultSize: 'Unlimited' },
        'DisplayName,UserPrincipalName,PrimarySmtpAddress,RecipientTypeDetails,ForwardingSmtpAddress,ForwardingAddress,DeliverToMailboxAndForward,HiddenFromAddressListsEnabled,LitigationHoldEnabled,ArchiveStatus,ProhibitSendReceiveQuota,WhenCreated,ExternalDirectoryObjectId,EmailAddresses'
      );
      const TYPES = { UserMailbox: 'User', SharedMailbox: 'Shared', RoomMailbox: 'Room', EquipmentMailbox: 'Equipment', SchedulingMailbox: 'Scheduling', DiscoveryMailbox: 'Discovery' };
      data.mailboxes = list
        .filter((m) => m.RecipientTypeDetails !== 'DiscoveryMailbox')
        .map((m) => ({
          name: m.DisplayName || '',
          address: m.PrimarySmtpAddress || m.UserPrincipalName || '',
          upn: m.UserPrincipalName || '',
          type: TYPES[m.RecipientTypeDetails] || m.RecipientTypeDetails || '',
          forwardTo: String(m.ForwardingSmtpAddress || '').replace(/^smtp:/i, '') || (m.ForwardingAddress ? String(m.ForwardingAddress) : ''),
          keepCopy: !!m.DeliverToMailboxAndForward,
          hidden: !!m.HiddenFromAddressListsEnabled,
          litigationHold: !!m.LitigationHoldEnabled,
          archive: String(m.ArchiveStatus || '').toLowerCase() === 'active',
          quota: String(m.ProhibitSendReceiveQuota || '').replace(/\s*\(.*\)$/, ''),
          aliases: asList(m.EmailAddresses)
            .map(String)
            .filter((a) => /^smtp:/.test(a)) // lower-case smtp: = extra addresses
            .map((a) => a.slice(5)),
          created: toMs(m.WhenCreated),
          size: null,
          items: null,
          lastLogon: null,
          protocols: null,
          fullAccess: null,
        }))
        .sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name));
    });

    step('mailboxSizes', 'Mailbox sizes', async () => {
      const some = data.mailboxes.slice(0, MAX_MAILBOX_STATS);
      let failed = 0;
      await mapLimit(some, 8, async (m) => {
        try {
          const [s] = await exchange.run('Get-MailboxStatistics', { Identity: m.address }, 'TotalItemSize,ItemCount,LastLogonTime,LastUserActionTime');
          if (!s) return;
          m.size = toBytes(s.TotalItemSize);
          m.items = s.ItemCount != null ? Number(s.ItemCount) : null;
          m.lastLogon = toMs(s.LastUserActionTime) || toMs(s.LastLogonTime);
        } catch {
          failed++;
        }
      });
      if (failed && failed === some.length) throw new Error('Mailbox sizes could not be read.');
      if (failed) note('mailboxSizes', `Sizes could not be read for ${failed} mailbox${failed === 1 ? '' : 'es'}.`, 'error');
      if (data.mailboxes.length > MAX_MAILBOX_STATS) note('mailboxSizes', `Sizes are shown for the first ${MAX_MAILBOX_STATS} mailboxes.`, 'info');
    });

    step('protocols', 'Mail apps and protocols', async () => {
      const list = await exchange.run('Get-CASMailbox', { ResultSize: 'Unlimited' }, 'PrimarySmtpAddress,PopEnabled,ImapEnabled,ActiveSyncEnabled,OWAEnabled,MAPIEnabled,SmtpClientAuthenticationDisabled');
      const by = new Map(list.map((c) => [String(c.PrimarySmtpAddress || '').toLowerCase(), c]));
      for (const m of data.mailboxes) {
        const c = by.get(m.address.toLowerCase());
        if (!c) continue;
        m.protocols = {
          outlook: c.MAPIEnabled !== false,
          web: c.OWAEnabled !== false,
          mobile: c.ActiveSyncEnabled !== false,
          pop: !!c.PopEnabled,
          imap: !!c.ImapEnabled,
          smtpAuth: c.SmtpClientAuthenticationDisabled == null ? null : !c.SmtpClientAuthenticationDisabled,
        };
      }
    });

    step('permissions', 'Shared mailbox access', async () => {
      const shared = data.mailboxes.filter((m) => m.type === 'Shared');
      await mapLimit(shared, 5, async (m) => {
        try {
          const perms = await exchange.run('Get-MailboxPermission', { Identity: m.address });
          m.fullAccess = uniq(
            perms
              .filter((p) => !p.IsInherited && !p.Deny && asList(p.AccessRights).join(',').includes('FullAccess'))
              .map((p) => String(p.User || ''))
              .filter((u) => u && !/^NT AUTHORITY\\|^S-1-5-/i.test(u))
          );
        } catch {
          /* left blank */
        }
      });
    });

    step('contacts', 'Contacts', async () => {
      const c = await exchange.run('Get-MailContact', { ResultSize: 'Unlimited' }, 'DisplayName,ExternalEmailAddress,HiddenFromAddressListsEnabled');
      data.contacts = c.map((x) => ({ name: x.DisplayName || '', address: String(x.ExternalEmailAddress || '').replace(/^smtp:/i, ''), hidden: !!x.HiddenFromAddressListsEnabled })).sort((a, b) => a.name.localeCompare(b.name));
      const u = await exchange.run('Get-MailUser', { ResultSize: 'Unlimited' }, 'DisplayName,ExternalEmailAddress,UserPrincipalName,RecipientTypeDetails');
      data.mailUsers = u
        .filter((x) => x.RecipientTypeDetails !== 'GuestMailUser')
        .map((x) => ({ name: x.DisplayName || '', address: String(x.ExternalEmailAddress || '').replace(/^smtp:/i, ''), upn: x.UserPrincipalName || '' }))
        .sort((a, b) => a.name.localeCompare(b.name));
    });

    step('mobile', 'Phones and tablets', async () => {
      const list = await exchange.run('Get-MobileDevice', { ResultSize: 'Unlimited' }, 'FriendlyName,DeviceModel,DeviceOS,UserDisplayName,FirstSyncTime,DeviceAccessState,ClientType');
      data.mobileDevices = list
        .map((d) => ({
          name: d.FriendlyName || d.DeviceModel || '',
          model: d.DeviceModel || '',
          os: d.DeviceOS || '',
          user: String(d.UserDisplayName || '').split('/').pop().split('\\').pop(),
          firstSync: toMs(d.FirstSyncTime),
          access: d.DeviceAccessState || '',
          app: d.ClientType || '',
        }))
        .sort((a, b) => a.user.localeCompare(b.user));
    });

    step('mailflow', 'Mail flow settings', async () => {
      const rules = await exchange.run('Get-TransportRule', {}, 'Name,State,Priority,Mode,Description,WhenChanged');
      data.transportRules = rules
        .map((r) => ({ name: r.Name || '', on: String(r.State) === 'Enabled', priority: Number(r.Priority) || 0, mode: r.Mode || '', description: String(r.Description || '').trim(), changed: toMs(r.WhenChanged) }))
        .sort((a, b) => a.priority - b.priority);
      const inbound = await exchange.run('Get-InboundConnector', {}, 'Name,Enabled,ConnectorType,SenderDomains,SenderIPAddresses,RequireTls');
      data.inboundConnectors = inbound.map((c) => ({ name: c.Name || '', on: c.Enabled !== false, type: c.ConnectorType || '', from: [...asList(c.SenderDomains), ...asList(c.SenderIPAddresses)].map(String).join(', '), tls: !!c.RequireTls }));
      const outbound = await exchange.run('Get-OutboundConnector', {}, 'Name,Enabled,ConnectorType,RecipientDomains,SmartHosts,TlsSettings');
      data.outboundConnectors = outbound.map((c) => ({ name: c.Name || '', on: c.Enabled !== false, type: c.ConnectorType || '', to: asList(c.RecipientDomains).map(String).join(', '), via: asList(c.SmartHosts).map(String).join(', '), tls: c.TlsSettings || '' }));
    });

    step('dkim', 'DKIM signing', async () => {
      const list = await exchange.run('Get-DkimSigningConfig', {}, 'Domain,Enabled,Status,Selector1CNAME,Selector2CNAME');
      data.dkim = list
        .map((d) => ({ domain: d.Domain || '', on: !!d.Enabled, status: d.Status || '', selector1: d.Selector1CNAME || '', selector2: d.Selector2CNAME || '' }))
        .sort((a, b) => a.domain.localeCompare(b.domain));
    });

    step('mailSettings', 'Exchange settings', async () => {
      const [org] = await exchange.run('Get-OrganizationConfig', {}, 'AuditDisabled,OAuth2ClientProfileEnabled,IsDehydrated');
      const [transport] = await exchange.run('Get-TransportConfig', {}, 'SmtpClientAuthenticationDisabled');
      let unifiedAudit = null;
      try {
        const [a] = await exchange.run('Get-AdminAuditLogConfig', {}, 'UnifiedAuditLogIngestionEnabled');
        if (a && a.UnifiedAuditLogIngestionEnabled != null) unifiedAudit = !!a.UnifiedAuditLogIngestionEnabled;
      } catch {
        /* not every admin role can read it */
      }
      data.mailSettings = {
        unifiedAudit,
        auditOn: org ? !org.AuditDisabled : null,
        modernAuth: org && org.OAuth2ClientProfileEnabled != null ? !!org.OAuth2ClientProfileEnabled : null,
        smtpAuthOff: transport && transport.SmtpClientAuthenticationDisabled != null ? !!transport.SmtpClientAuthenticationDisabled : null,
      };
    });

    step('recentMail', 'Recent mail', async () => {
      const end = new Date(now);
      const start = new Date(now - DAY);
      let list;
      try {
        list = await exchange.run('Get-MessageTraceV2', { StartDate: start.toISOString(), EndDate: end.toISOString(), ResultSize: 1000 });
      } catch {
        list = await exchange.run('Get-MessageTrace', { StartDate: start.toISOString(), EndDate: end.toISOString(), PageSize: 1000 });
      }
      data.recentMail = list
        .map((m) => ({ when: toMs(m.Received), from: m.SenderAddress || '', to: m.RecipientAddress || '', subject: m.Subject || '', status: m.Status || '', size: Number(m.Size) || null }))
        .sort((a, b) => (b.when || 0) - (a.when || 0))
        .slice(0, 1000);
      if (list.length >= 1000) note('recentMail', 'Showing the newest 1,000 messages from the last 24 hours.', 'info');
    });
  } else {
    note('exchange', exchangeError || 'Exchange Online could not be reached, so mailboxes and mail settings are not included.', 'exchange');
  }

  // Public DNS for every domain the tenant sends mail from (works without Exchange too).
  if (dns) {
    step('mailChecks', 'Mail domain checks', async () => {
      const domains = data.domains.filter((x) => x.verified && x.services.includes('Email') && !x.isInitial).map((x) => x.name);
      const dkimBy = new Map(data.dkim.map((k) => [k.domain.toLowerCase(), k]));
      data.mailChecks = await mapLimit(domains, 4, (domain) => {
        const k = dkimBy.get(domain.toLowerCase());
        return checkDomain(domain, dns, { dkim: k ? { enabled: k.on, selector1: k.selector1, selector2: k.selector2 } : null });
      });
    });
  }

  // ---------------------------------------------------------- App secrets and certificates
  // Scanners, Xero, backup tools and the like sign in to Microsoft 365 as an app, with a
  // secret or certificate that runs out after a year or two; when it does they quietly stop.
  step('apps', 'App secrets and certificates', async () => {
    const apps = await graph.all('applications?$select=id,appId,displayName,passwordCredentials,keyCredentials&$top=999');
    const out = [];
    for (const a of apps) {
      for (const [kind, list] of [
        ['secret', a.passwordCredentials || []],
        ['certificate', (a.keyCredentials || []).filter((k) => !k.usage || /verify/i.test(k.usage))],
      ]) {
        const ends = list.map((c) => ({ end: toMs(c.endDateTime), name: c.displayName || '' })).filter((c) => c.end);
        if (!ends.length) continue;
        const latest = ends.reduce((x, y) => (y.end > x.end ? y : x));
        out.push({ app: a.displayName || a.appId || 'App', appId: a.appId || '', kind, end: latest.end, name: latest.name, count: ends.length });
      }
    }
    // Single sign-on apps (SAML) have a signing certificate of their own.
    try {
      const sps = await graph.all("servicePrincipals?$select=appId,displayName,preferredTokenSigningKeyEndDateTime,accountEnabled&$filter=preferredSingleSignOnMode eq 'saml'&$top=999");
      for (const sp of sps) {
        const end = toMs(sp.preferredTokenSigningKeyEndDateTime);
        if (end && sp.accountEnabled !== false) out.push({ app: sp.displayName || sp.appId || 'App', appId: sp.appId || '', kind: 'sso', end, name: '', count: 1 });
      }
    } catch (e) {
      if (e && e.code === 'NOT_RECORDED') throw e;
      /* single sign-on certificates are a bonus */
    }
    data.appCreds = out.sort((x, y) => x.end - y.end);
  });

  // ---------------------------------------------------------- Domain names
  // When each of the tenant's domain names has to be renewed with its registrar.
  if (rdap) {
    step('domainExpiry', 'Domain names', async () => {
      const { domainsToCheck } = require('./rdap');
      const names = domainsToCheck(data.domains);
      const out = [];
      let failed = 0;
      await mapLimit(names.slice(0, 30), 4, async (domain) => {
        try {
          const r = await rdap.lookup(domain);
          out.push({ domain, expires: r.expires, registrar: r.registrar, notFound: !!r.notFound });
        } catch (e) {
          if (e && e.code === 'NOT_RECORDED') throw e;
          failed++;
          out.push({ domain, expires: null, registrar: '', failed: true });
        }
      });
      data.domainExpiry = out.sort((a, b) => (a.expires || Infinity) - (b.expires || Infinity));
      if (failed && failed === names.length) throw new Error("The domain registries couldn't be reached");
    });
  }

  // ---------------------------------------------------------- Billing
  // Who's billed, how they pay and whether each subscription renews by itself. Optional:
  // Microsoft only shares this for billing accounts on the Microsoft Customer Agreement, and
  // only with admins who have a billing role, so it never makes the report look incomplete.
  if (billing) {
    step('billing', 'Billing', async () => {
      try {
        data.billing = await readBilling(billing);
      } catch (e) {
        if (e && e.code === 'NOT_RECORDED') throw e;
        data.billing = { accounts: [], profiles: [], subs: [], why: billingWhy(e) };
      }
      matchBilling(data.licences, data.billing.subs);
    });
  } else if (billingError) {
    note('billing', billingError, 'info');
  }

  // ---------------------------------------------------------- run
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    onProgress({ step: s.label, done: i, total: steps.length });
    try {
      await s.fn();
    } catch (e) {
      note(s.key, friendlyError(e), ['billing', 'domainExpiry', 'apps'].includes(s.key) ? 'info' : errorKind(e, s.key));
    }
  }
  onProgress({ step: 'Building the report', done: steps.length, total: steps.length });
  markReplaced(data);
  data.checks = findings(data, now);
  return data;
}

// ---- billing

const cardText = (c) => [c.brand || (/card/i.test(c.kind) ? 'Card' : c.kind), c.last4 ? `ending ${c.last4}` : ''].filter(Boolean).join(' ');

function billingWhy(e) {
  const status = e && e.status;
  const msg = String((e && e.message) || '');
  if (status === 401 || status === 403 || /authoriz|permission|forbidden|denied/i.test(msg))
    return "This admin account can't see billing. In the Microsoft 365 admin centre, Billing, Billing accounts, give it a billing account role (Billing account reader is enough).";
  if (status === 0) return 'Could not reach Microsoft billing.';
  return msg ? `Microsoft billing replied: ${msg.slice(0, 160)}` : `Microsoft billing replied with an error (${status || 'unknown'}).`;
}

async function readBilling(billing) {
  const out = { accounts: [], profiles: [], subs: [], why: '' };
  const accounts = await billing.all('providers/Microsoft.Billing/billingAccounts');
  for (const a of accounts) {
    const p = a.properties || {};
    out.accounts.push({ id: a.id || '', name: p.displayName || a.name || '', agreement: p.agreementType || '', type: p.accountType || '', status: p.accountStatus || '', soldTo: (p.soldTo && p.soldTo.companyName) || '' });
  }
  const mca = accounts.filter((a) => /MicrosoftCustomerAgreement/i.test((a.properties || {}).agreementType || ''));
  if (!accounts.length) {
    out.why = "Microsoft shows no billing account to this admin. Usually the licences are bought through a supplier (who bills the customer), or the admin has no billing role.";
    return out;
  }
  if (!mca.length) {
    const partner = out.accounts.some((a) => /Partner/i.test(a.agreement));
    out.why = partner
      ? 'Bought through a supplier: the supplier holds the billing details and sets auto-renew.'
      : "This tenant's billing account is the older kind (Microsoft Online Services Program). Microsoft doesn't share who pays or auto-renew for those; check in the admin centre.";
    return out;
  }
  const problems = [];
  for (const a of mca) {
    let profiles = [];
    try {
      profiles = await billing.all(`${a.id}/billingProfiles`);
    } catch (e) {
      if (e && e.code === 'NOT_RECORDED') throw e;
      problems.push(billingWhy(e));
    }
    for (const bp of profiles) {
      const p = bp.properties || {};
      const to = p.billTo || {};
      const profile = {
        id: String(bp.id || '').toLowerCase(),
        name: p.displayName || bp.name || '',
        billTo: to.companyName || [to.firstName, to.lastName].filter(Boolean).join(' ') || '',
        email: to.email || '',
        status: p.status || '',
        cards: [],
        cardsWhy: '',
      };
      try {
        for (const m of await billing.all(`${bp.id}/paymentMethodLinks`)) {
          const q = { ...((m.properties && m.properties.paymentMethod) || {}), ...(m.properties || {}) };
          profile.cards.push({
            kind: q.family || '',
            brand: q.paymentMethodType && !/^(none|unknown)$/i.test(q.paymentMethodType) ? String(q.paymentMethodType).replace(/^./, (c) => c.toUpperCase()) : q.displayName || '',
            last4: String(q.lastFourDigits || '').replace(/\D/g, '').slice(-4),
            expires: q.expiration || '',
            holder: q.accountHolderName || '',
            status: q.status || '',
          });
        }
      } catch (e) {
        if (e && e.code === 'NOT_RECORDED') throw e;
        profile.cardsWhy = billingWhy(e);
      }
      out.profiles.push(profile);
    }
    try {
      for (const bs of await billing.all(`${a.id}/billingSubscriptions`)) {
        const p = bs.properties || {};
        const ar = String(p.autoRenew || '');
        out.subs.push({
          id: String(bs.name || '').toLowerCase(),
          name: p.displayName || p.skuDescription || p.productType || '',
          sku: p.skuDescription || '',
          seats: p.quantity != null ? Number(p.quantity) : null,
          // How many seats it renews with: lower than seats when it's been lowered for renewal.
          renewSeats: p.renewalTermDetails && p.renewalTermDetails.quantity != null && Number.isFinite(Number(p.renewalTermDetails.quantity)) ? Number(p.renewalTermDetails.quantity) : null,
          autoRenew: /^on$/i.test(ar) ? true : /^off$/i.test(ar) ? false : null,
          status: p.status || '',
          termEnd: toMs(p.termEndDate),
          profileId: String(p.billingProfileId || '').toLowerCase(),
          profile: p.billingProfileDisplayName || '',
        });
      }
    } catch (e) {
      if (e && e.code === 'NOT_RECORDED') throw e;
      problems.push(billingWhy(e));
    }
  }
  // The profile's name, where Microsoft only gave its ID on the subscription.
  for (const x of out.subs) {
    const p = !x.profile && out.profiles.find((y) => y.id && y.id === x.profileId);
    if (p) x.profile = p.name;
  }
  out.why = problems[0] || '';
  return out;
}

// Puts auto-renew and who pays on each of the tenant's subscriptions. Microsoft's billing
// subscription is matched by its ID where it gives one, otherwise by licence name and end date.
function matchBilling(licences, subs) {
  if (!Array.isArray(subs) || !subs.length) return;
  const left = new Set(subs);
  const norm = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const sameDay = (a, b) => a && b && Math.abs(a - b) <= 36 * 3600 * 1000;
  const put = (x, b) => {
    left.delete(b);
    x.autoRenew = b.autoRenew;
    x.billedTo = b.profile || '';
    if (b.renewSeats != null) x.renewSeats = b.renewSeats;
    x.billingId = b.id;
  };
  const all = [];
  for (const l of licences || []) for (const x of l.subs || []) all.push({ l, x });
  for (const { x } of all) {
    const b = [...left].find((y) => y.id && (x.ids || []).includes(y.id));
    if (b) put(x, b);
  }
  for (const { l, x } of all) {
    if (x.billingId || x.ended) continue;
    const names = [norm(l.name), norm(l.code)].filter(Boolean);
    const like = [...left].filter((y) => sameDay(y.termEnd, x.next) && names.some((n) => n && (norm(y.name).includes(n) || n.includes(norm(y.name)) || norm(y.sku) === n)));
    const b = like.find((y) => y.seats === x.seats) || like[0];
    if (b) put(x, b);
  }
}

// A licence whose subscriptions all ended is only a problem if someone would be left without
// a licence: often the customer moved to another one (Basic to Standard, say) and the old one
// is just waiting to be deleted. Then it's "Replaced", not "Expired".
//   l.stranded: users (signed-in allowed) who have it and no other paid licence still in use
function markReplaced(d) {
  const ended = (l) => l.subStatus === 'Expired' || /suspended|lockedout|disabled/i.test(l.status || '');
  const inUse = new Set(d.licences.filter((l) => !l.free && !ended(l) && l.total > 0).map((l) => l.name));
  if (!Array.isArray(d.users) || !d.users.length) return;
  for (const l of d.licences) {
    if (!ended(l) && l.subStatus !== 'Warning') continue;
    const holders = d.users.filter((u) => u.enabled && (u.licences || []).includes(l.name));
    const stranded = holders.filter((u) => !(u.licences || []).some((x) => x !== l.name && inUse.has(x)));
    l.stranded = stranded.length;
    l.strandedNames = stranded.slice(0, 10).map((u) => u.name);
    if (!ended(l)) continue; // still working for now: keep the warning
    if (!stranded.length && inUse.size) {
      l.subStatus = 'Replaced';
      l.replacedBy = [...inUse];
      l.suspended = 0;
      l.warning = 0;
    }
  }
}

// Things worth a look, worst first. Only facts the report itself shows.
function findings(d, now = Date.now()) {
  const out = [];
  const add = (level, text, tab) => out.push({ level, text, tab });
  const ga = d.roles.find((r) => r.name === 'Global Administrator');
  const gaUsers = ga ? ga.members.filter((m) => m.kind === 'user') : [];
  const userById = new Map(d.users.map((u) => [u.id, u]));

  const adminIds = new Set(d.roles.flatMap((r) => r.members.filter((m) => m.kind === 'user').map((m) => m.id)));
  const noMfa = [...adminIds].map((id) => userById.get(id)).filter((u) => u && u.enabled && u.mfa && !u.mfa.registered);
  if (noMfa.length) add('bad', `${noMfa.length} admin${noMfa.length === 1 ? ' has' : 's have'} no MFA method set up: ${noMfa.map((u) => u.name).join(', ')}.`, 'admins');

  const caOn = d.security.caPolicies ? d.security.caPolicies.filter((p) => p.state === 'On').length : 0;
  if (d.security.securityDefaults === false && !caOn) add('bad', 'Security defaults are off and no Conditional Access policy is on, so nothing in the tenant requires MFA.', 'overview');

  if (gaUsers.length > 4) add('warn', `${gaUsers.length} accounts are Global Administrators. Microsoft recommends fewer than 5.`, 'admins');
  if (gaUsers.length === 1) add('info', 'Only one account is a Global Administrator. A second (break-glass) account avoids being locked out.', 'admins');

  const blockedLicensed = d.users.filter((u) => !u.enabled && u.licences.length);
  if (blockedLicensed.length) add('warn', `${blockedLicensed.length} blocked account${blockedLicensed.length === 1 ? ' still has' : 's still have'} a licence.`, 'users');

  const spare = d.licences.filter((l) => !l.free && l.total - l.used > 0);
  if (spare.length) add('info', `Unassigned paid licences: ${spare.map((l) => `${l.total - l.used} × ${l.name}`).join(', ')}.`, 'licences');
  const over = d.licences.filter((l) => l.used > l.total && l.total > 0 && l.subStatus !== 'Replaced');
  if (over.length) add('warn', `More licences assigned than owned: ${over.map((l) => l.name).join(', ')}.`, 'licences');
  const expiring = d.licences.filter((l) => l.subStatus !== 'Replaced' && (l.warning > 0 || /warning|suspended/i.test(l.status) || l.subStatus === 'Expired' || l.subStatus === 'Warning'));
  if (expiring.length) {
    add(
      'warn',
      `Licences expired or about to stop working: ${expiring.map((l) => (l.stranded ? `${l.name} (${l.stranded} user${l.stranded === 1 ? '' : 's'} with no other licence: ${(l.strandedNames || []).join(', ')}${l.stranded > (l.strandedNames || []).length ? '…' : ''})` : l.name)).join(', ')}.`,
      'licences'
    );
  }
  // One licence over many subscriptions renewing on different days: easy to lose track of.
  const split = d.licences.filter((l) => !l.free && Array.isArray(l.subs) && new Set(l.subs.filter((x) => !x.ended && x.next).map((x) => new Date(x.next).toDateString())).size >= 3);
  if (split.length) {
    add(
      'info',
      `Licences bought as several subscriptions that renew on different dates (worth adding them to one at renewal): ${split
        .map((l) => {
          const live = l.subs.filter((x) => !x.ended);
          return `${l.name} (${live.length} subscriptions, ${new Set(live.filter((x) => x.next).map((x) => new Date(x.next).toDateString())).size} dates)`;
        })
        .join(', ')}.`,
      'licences'
    );
  }
  const replaced = d.licences.filter((l) => l.subStatus === 'Replaced' && l.used > 0);
  if (replaced.length) add('info', `Ended licences still on users who have another one (Microsoft removes them in time, or remove them yourself): ${replaced.map((l) => `${l.name} (${l.used})`).join(', ')}.`, 'licences');
  const soon = d.licences.filter((l) => !expiring.includes(l) && l.nextDate && l.nextDate - now <= 30 * DAY && l.nextDate >= now - DAY);
  const trials = soon.filter((l) => l.trial);
  if (trials.length) add('warn', `Trial ending within 30 days: ${trials.map((l) => `${l.name} (${new Date(l.nextDate).toISOString().slice(0, 10)})`).join(', ')}.`, 'licences');

  // App secrets and certificates that have run out or run out within 30 days.
  const ymd = (ms) => new Date(ms).toISOString().slice(0, 10);
  const KIND = { secret: 'secret', certificate: 'certificate', sso: 'single sign-on certificate' };
  const creds = (d.appCreds || []).filter((c) => c.end < now + 30 * DAY && c.end > now - 60 * DAY);
  const credGone = creds.filter((c) => c.end <= now);
  const credSoon = creds.filter((c) => c.end > now);
  if (credGone.length) add('bad', `App ${credGone.length === 1 ? 'sign-in has' : 'sign-ins have'} run out, so ${credGone.length === 1 ? 'that app has' : 'those apps have'} probably stopped working: ${credGone.map((c) => `${c.app} (${KIND[c.kind]}, ${ymd(c.end)})`).join(', ')}.`, 'admins');
  if (credSoon.length) add('warn', `App ${credSoon.length === 1 ? 'sign-in runs' : 'sign-ins run'} out within 30 days: ${credSoon.map((c) => `${c.app} (${KIND[c.kind]}, ${ymd(c.end)})`).join(', ')}.`, 'admins');

  // Domain names that have to be renewed with the registrar soon.
  const doms = (d.domainExpiry || []).filter((x) => x.expires && x.expires < now + 60 * DAY);
  if (doms.length) add(doms.some((x) => x.expires < now + 14 * DAY) ? 'bad' : 'warn', `Domain name${doms.length === 1 ? '' : 's'} to renew with the registrar: ${doms.map((x) => `${x.domain} (${x.expires < now ? 'ran out' : 'runs out'} ${ymd(x.expires)}${x.registrar ? `, ${x.registrar}` : ''})`).join(', ')}. When a domain lapses, its email and website stop.`, 'overview');
  const renewing = soon.filter((l) => !l.trial && !l.free);
  if (renewing.length) add('info', `Renewing or ending within 30 days: ${renewing.map((l) => l.name).join(', ')}.`, 'licences');

  const forwarding = d.mailboxes.filter((m) => m.forwardTo);
  if (forwarding.length) add('warn', `${forwarding.length} mailbox${forwarding.length === 1 ? ' forwards' : 'es forward'} mail: ${forwarding.map((m) => `${m.name} → ${m.forwardTo}`).join(', ')}.`, 'mailboxes');

  if (d.mailSettings && d.mailSettings.smtpAuthOff === false) add('info', 'SMTP AUTH is allowed for the whole organisation. Turn it off unless a printer or app needs it.', 'mail');
  if (d.mailSettings && d.mailSettings.auditOn === false) add('warn', 'Mailbox auditing is turned off.', 'mail');

  if (d.mailChecks && d.mailChecks.length) {
    // The DNS checks cover DKIM too (and more), so they replace the plain "DKIM is off" line.
    const fixes = d.mailChecks.filter((m) => m.status === 'FIX');
    for (const m of fixes) {
      const first = m.issues.filter((i) => i.level === 'fix').map((i) => i.text.replace(/\.$/, ''));
      add('bad', `${m.domain}: ${first.slice(0, 2).join('; ')}${first.length > 2 ? ` (+${first.length - 2} more)` : ''}. What to change is in Mail settings.`, 'mail');
    }
    const errs = d.mailChecks.filter((m) => m.status === 'ERROR');
    if (errs.length) add('info', `Mail checks couldn't look up DNS for ${errs.map((m) => m.domain).join(', ')}.`, 'mail');
  } else {
    const mailDomains = new Set(d.domains.filter((x) => x.verified && x.services.includes('Email') && !x.isInitial).map((x) => x.name.toLowerCase()));
    const dkimOff = d.dkim.filter((x) => !x.on && mailDomains.has(x.domain.toLowerCase()));
    if (dkimOff.length) add('warn', `DKIM signing is off for ${dkimOff.map((x) => x.domain).join(', ')}.`, 'mail');
  }

  if (d.users.some((u) => u.lastSignIn !== undefined)) {
    const stale = d.users.filter((u) => u.enabled && !u.guest && u.licences.length && u.lastSignIn !== undefined && (!u.lastSignIn || now - u.lastSignIn > STALE_DAYS * DAY));
    if (stale.length) add('info', `${stale.length} licensed account${stale.length === 1 ? " hasn't" : "s haven't"} signed in for ${STALE_DAYS} days.`, 'users');
  }

  const full = d.mailboxes.filter((m) => m.size && /GB/.test(m.quota) && m.size > 0.9 * parseFloat(m.quota) * 1024 ** 3);
  if (full.length) add('warn', `${full.length} mailbox${full.length === 1 ? ' is' : 'es are'} over 90% full: ${full.map((m) => m.name).join(', ')}.`, 'mailboxes');

  if (d.org && d.org.dirSync && d.org.lastDirSync && now - d.org.lastDirSync > DAY) add('warn', "Directory sync from the on-premises server hasn't run in over a day.", 'overview');

  const rank = { bad: 0, warn: 1, info: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}

module.exports = { collect, findings, markReplaced, matchBilling, cardText, toMs, toBytes, friendlyError, errorKind, plainText };
