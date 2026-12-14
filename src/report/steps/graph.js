'use strict';
// Steps that read Microsoft Graph: the organisation, licences, users, admins, groups, devices, security.
// collect() (report/collect.js) calls this to add its steps, in order, then runs them all.

const { GRAPH_METHODS, MAX_GROUP_COUNTS, NOT_MFA, REG_METHODS, errorKind, friendlyError, plainText, toMs, uniq } = require('../util');
const { isFreeSku, isNonprofit, skuName } = require('../skus');
const { mapLimit } = require('../api');

function graphSteps({ data, graph, note, now, step, tenantId }) {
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
        templateId: r.roleTemplateId || '',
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
      // Who and what each policy covers, by name. Role names come from the role templates
      // (a policy can name a role nobody holds yet); group members only for the groups a policy
      // names, so excluded admins can be found.
      let roleNames = new Map((data.roles || []).map((r) => [r.templateId, r.name]));
      try {
        roleNames = new Map((await graph.all('directoryRoleTemplates')).map((t) => [t.id, t.displayName]));
      } catch {
        /* the role names from Admin roles will do */
      }
      const groupIds = uniq(ca.flatMap((p) => [...((p.conditions && p.conditions.users && p.conditions.users.includeGroups) || []), ...((p.conditions && p.conditions.users && p.conditions.users.excludeGroups) || [])])).slice(0, 40);
      const groupMembers = new Map();
      await mapLimit(groupIds, 5, async (id) => {
        try {
          groupMembers.set(id, (await graph.all(`groups/${encodeURIComponent(id)}/transitiveMembers?$select=id`)).map((m) => m.id));
        } catch {
          groupMembers.set(id, null);
        }
      });
      const groupNames = new Map((data.groups || []).map((g) => [g.id, g.name]));
      data.security.caPolicies = ca.map((p) => caPolicy(p, { users: userById(), roleNames, groupNames, groupMembers }));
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
    // Every recommendation that applies to this tenant (Microsoft only scores those it has the
    // licences for), with how far along it is and anything an admin marked in the Defender portal.
    const all = (latest.controlScores || [])
      .map((c) => {
        const p = byId.get(c.controlName) || {};
        const max = Number(p.maxScore) || 0;
        const score = Number(c.score) || 0;
        const marked = (Array.isArray(p.controlStateUpdates) ? p.controlStateUpdates : [])
          .filter((u) => u && u.state && u.state !== 'Default')
          .sort((a, b) => (toMs(b.updatedDateTime) || 0) - (toMs(a.updatedDateTime) || 0))[0];
        return {
          id: String(c.controlName || ''),
          title: p.title || c.controlName,
          category: c.controlCategory || p.controlCategory || '',
          service: p.service || '',
          score,
          max,
          gain: Math.max(0, max - score),
          state: max > 0 && score >= max ? 'done' : score > 0 ? 'partly' : 'todo',
          marked: marked ? { state: String(marked.state), by: String(marked.updatedBy || ''), at: toMs(marked.updatedDateTime) || null, comment: plainText(marked.comment, 300) } : null,
          status: plainText(c.implementationStatus, 400), // Microsoft's words on where this tenant is, e.g. "2 of 5 admins…"
          impact: p.userImpact || '', // Low / Moderate / High, or Unknown for many controls
          impactText: plainText(p.remediationImpact, 600), // what changes for users, in Microsoft's words
          steps: plainText(p.remediation, 2000), // how to do it
          cost: p.implementationCost || '',
          actionType: p.actionType || '',
          url: typeof p.actionUrl === 'string' ? p.actionUrl.slice(0, 500) : '',
          deprecated: !!p.deprecated,
        };
      })
      .filter((a) => !a.deprecated && a.max > 0)
      .sort((a, b) => b.gain - a.gain || b.max - a.max);
    // The five worth the most points, for the Overview.
    const actions = all.filter((a) => a.gain > 0).slice(0, 5);
    data.secureScore = {
      current: Number(latest.currentScore) || 0,
      max: Number(latest.maxScore) || 0,
      // Microsoft's average across all organisations, in points. It sometimes sends 0 when it has
      // no figure, so 0 means "not known".
      average: avg && Number(avg.averageScore) > 0 ? Number(avg.averageScore) : null,
      at: toMs(latest.createdDateTime),
      actions,
      all,
      // One point a day, oldest first: { at, pct, current, max }. Points and the maximum show
      // whether a fall came from losing points or from Microsoft adding recommendations.
      history: mine
        .filter((x) => Number(x.maxScore) > 0 && toMs(x.createdDateTime))
        .map((x) => ({ at: toMs(x.createdDateTime), pct: Math.round((Number(x.currentScore) / Number(x.maxScore)) * 1000) / 10, current: Math.round(Number(x.currentScore) * 100) / 100, max: Number(x.maxScore) }))
        .sort((a, b) => a.at - b.at),
    };
  });
}


// ---- Conditional Access: one policy, in words, plus the ids the gap checks need.
const CA_CONTROLS = { mfa: 'MFA', block: 'Block', compliantDevice: 'Compliant device', domainJoinedDevice: 'Hybrid joined device', approvedApplication: 'Approved app', compliantApplication: 'App protection policy', passwordChange: 'Password change' };
const CA_SPECIAL = { All: 'All users', None: 'Nobody', GuestsOrExternalUsers: 'Guests and external users' };
const CA_APPS = { All: 'All apps', None: 'No apps', Office365: 'Office 365', MicrosoftAdminPortals: 'Microsoft admin portals' };
const CA_CLIENTS = { all: 'All', browser: 'Browser', mobileAppsAndDesktopClients: 'Mobile and desktop apps', exchangeActiveSync: 'Exchange ActiveSync (old)', other: 'Other old clients' };
function caPolicy(p, { users, roleNames, groupNames, groupMembers }) {
  const c = p.conditions || {};
  const u = c.users || {};
  const a = c.applications || {};
  const g = p.grantControls || {};
  const sc = p.sessionControls || {};
  const userName = (id) => CA_SPECIAL[id] || (users.get(id) ? users.get(id).name : 'A deleted user');
  const groupName = (id) => `${groupNames.get(id) || 'A group'} (group)`;
  const roleName = (id) => `${roleNames.get(id) || 'A role'} (role)`;
  const who = (us = [], gs = [], rs = []) => [...us.map(userName), ...gs.map(groupName), ...rs.map(roleName)];
  const controls = (g.builtInControls || []).map((x) => CA_CONTROLS[x] || x);
  if (g.authenticationStrength && g.authenticationStrength.displayName) controls.push(`${g.authenticationStrength.displayName} (authentication strength)`);
  const session = [];
  if (sc.signInFrequency && sc.signInFrequency.isEnabled) session.push(sc.signInFrequency.frequencyInterval === 'everyTime' ? 'Sign in every time' : `Sign in again every ${sc.signInFrequency.value} ${sc.signInFrequency.type || ''}`.trim());
  if (sc.persistentBrowser && sc.persistentBrowser.isEnabled) session.push(sc.persistentBrowser.mode === 'never' ? 'Never stay signed in' : 'Stay signed in');
  if (sc.applicationEnforcedRestrictions && sc.applicationEnforcedRestrictions.isEnabled) session.push('Restrictions set by the app');
  const when = [];
  const clients = (c.clientAppTypes || []).filter((x) => x !== 'all');
  if (clients.length) when.push(`Using ${clients.map((x) => CA_CLIENTS[x] || x).join(', ')}`);
  if (c.platforms && (c.platforms.includePlatforms || []).length) when.push(`On ${c.platforms.includePlatforms.join(', ')}${(c.platforms.excludePlatforms || []).length ? ` (not ${c.platforms.excludePlatforms.join(', ')})` : ''}`);
  if (c.locations && (c.locations.includeLocations || []).length) when.push(`Locations: ${c.locations.includeLocations.map((x) => (x === 'All' ? 'any' : x === 'AllTrusted' ? 'trusted' : 'named')).join(', ')}${(c.locations.excludeLocations || []).length ? `, except ${c.locations.excludeLocations.map((x) => (x === 'AllTrusted' ? 'trusted' : 'named')).join(', ')} locations` : ''}`);
  if ((c.userRiskLevels || []).length) when.push(`User risk: ${c.userRiskLevels.join(', ')}`);
  if ((c.signInRiskLevels || []).length) when.push(`Sign-in risk: ${c.signInRiskLevels.join(', ')}`);
  // Everyone a group the policy names contains, when it could be read (null: unknown).
  const membersOf = (ids = []) => {
    const out = [];
    for (const id of ids) {
      const m = groupMembers.get(id);
      if (m == null) return null;
      out.push(...m);
    }
    return out;
  };
  return {
    name: p.displayName || '',
    state: { enabled: 'On', disabled: 'Off', enabledForReportingButNotEnforced: 'Report only' }[p.state] || p.state || '',
    modified: toMs(p.modifiedDateTime || p.createdDateTime),
    users: who(u.includeUsers, u.includeGroups, u.includeRoles),
    excluded: who(u.excludeUsers, u.excludeGroups, u.excludeRoles),
    apps: [...(a.includeApplications || []).map((x) => CA_APPS[x] || 'Named apps'), ...(a.includeUserActions || []).map((x) => (/registersecurityinfo/i.test(x) ? 'Registering security info' : 'A user action'))],
    appsExcluded: (a.excludeApplications || []).map((x) => CA_APPS[x] || 'Named apps'),
    when,
    controls,
    operator: g.operator || '',
    session,
    // For the gap checks.
    ids: {
      allUsers: (u.includeUsers || []).includes('All'),
      includeUsers: (u.includeUsers || []).filter((x) => !CA_SPECIAL[x]),
      excludeUsers: u.excludeUsers || [],
      includeRoles: u.includeRoles || [],
      excludeRoles: u.excludeRoles || [],
      includeGroupMembers: membersOf(u.includeGroups),
      excludeGroupMembers: membersOf(u.excludeGroups),
      allApps: (a.includeApplications || []).includes('All') || (a.includeApplications || []).includes('Office365') || (a.includeApplications || []).includes('MicrosoftAdminPortals'),
      mfa: (g.builtInControls || []).includes('mfa') || !!g.authenticationStrength,
      block: (g.builtInControls || []).includes('block'),
      conditional: !!(clients.length || (c.locations && (c.locations.includeLocations || []).some((x) => x !== 'All')) || (c.userRiskLevels || []).length || (c.signInRiskLevels || []).length || (c.platforms && (c.platforms.includePlatforms || []).some((x) => x !== 'all'))),
    },
  };
}

module.exports = { graphSteps };
