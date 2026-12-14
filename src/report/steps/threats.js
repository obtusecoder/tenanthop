'use strict';
// Steps that look for signs of a compromised account, open Defender alerts, and SharePoint and
// OneDrive sharing. What each finds is kept as it is; report/compromise.js weighs it up when
// the report is built, so rebuilt reports get any change to how signs are counted.
//
// Each part fills its own field of data.threats (null: it couldn't be read, with a note why).

const { DAY, plainText, toMs, uniq } = require('../util');
const { mapLimit } = require('../api');

const AUDIT_DAYS = 30;
const SIGNIN_DAYS = 7;
const MAX_RULE_MAILBOXES = 1500;

// Audit events kept, and what each is called in the report.
const AUDITS = {
  'Add member to role': 'role',
  'Add eligible member to role': 'role',
  'Consent to application': 'consent',
  'User registered security info': 'method',
  'Admin registered security info': 'method',
  'User deleted security info': 'methodRemoved',
  'Reset user password': 'passwordReset',
  'Reset password (self-service)': 'passwordReset',
  'Change user password': 'passwordChanged',
};

const who = (x) => (x && x.user && (x.user.userPrincipalName || x.user.displayName)) || (x && x.app && x.app.displayName) || '';

function threatSteps({ data, graph, exchange, note, now, step }) {
  step('riskyUsers', 'Risky users', async () => {
    // Only users still at risk. If the filter isn't accepted, read them all and keep those here.
    let list;
    try {
      list = await graph.all("identityProtection/riskyUsers?$filter=riskState eq 'atRisk' or riskState eq 'confirmedCompromised'");
    } catch (e) {
      if (e && (e.code === 'NOT_RECORDED' || e.status !== 400)) throw e;
      list = await graph.all('identityProtection/riskyUsers', { maxPages: 20 });
    }
    data.threats.riskyUsers = list.filter((r) => r.riskState === 'atRisk' || r.riskState === 'confirmedCompromised').map((r) => ({
      id: r.id || '',
      upn: r.userPrincipalName || '',
      name: r.userDisplayName || r.userPrincipalName || '',
      level: r.riskLevel || '', // low, medium, high, hidden, none
      state: r.riskState || '',
      detail: r.riskDetail || '',
      at: toMs(r.riskLastUpdatedDateTime),
    }));
  });

  step('alerts', 'Security alerts', async () => {
    const since = new Date(now - 90 * DAY).toISOString();
    // Filtered by date only (Microsoft doesn't accept every filter on status); resolved ones are dropped here.
    const list = await graph.all(`security/alerts_v2?$filter=createdDateTime ge ${since}&$top=500`, { maxPages: 4 });
    data.threats.alerts = list
      .filter((a) => a.status !== 'resolved')
      .map((a) => {
        const ev = Array.isArray(a.evidence) ? a.evidence : [];
        const users = uniq(
          ev
            .map((e) => (e.userAccount && (e.userAccount.userPrincipalName || e.userAccount.azureAdUserId)) || e.primaryAddress || '')
            .filter(Boolean)
            .map((x) => String(x).toLowerCase())
        );
        return {
          id: String(a.id || ''),
          title: plainText(a.title, 200),
          severity: a.severity || '', // informational, low, medium, high
          status: a.status || '', // new, inProgress
          category: a.category || '',
          source: a.serviceSource || a.detectionSource || '',
          created: toMs(a.createdDateTime),
          updated: toMs(a.lastUpdateDateTime),
          description: plainText(a.description, 600),
          action: plainText(a.recommendedActions, 800),
          url: typeof a.alertWebUrl === 'string' ? a.alertWebUrl.slice(0, 500) : '',
          users,
        };
      })
      .sort((a, b) => ['high', 'medium', 'low', 'informational'].indexOf(a.severity) - ['high', 'medium', 'low', 'informational'].indexOf(b.severity) || (b.created || 0) - (a.created || 0));
  });

  step('audits', 'Recent account changes', async () => {
    const since = new Date(now - AUDIT_DAYS * DAY).toISOString();
    const names = Object.keys(AUDITS)
      .map((n) => `activityDisplayName eq '${n.replace(/'/g, "''")}'`)
      .join(' or ');
    // If Microsoft finds the filter too complex, read the last 30 days and pick the events out here.
    let list;
    try {
      list = await graph.all(`auditLogs/directoryAudits?$filter=activityDateTime ge ${since} and (${names})&$top=999`, { maxPages: 5 });
    } catch (e) {
      if (e && (e.code === 'NOT_RECORDED' || e.status !== 400)) throw e;
      list = await graph.all(`auditLogs/directoryAudits?$filter=activityDateTime ge ${since}&$top=999`, { maxPages: 20 });
    }
    data.threats.audits = list
      .filter((a) => a.result !== 'failure' && AUDITS[a.activityDisplayName])
      .map((a) => {
        const kind = AUDITS[a.activityDisplayName] || 'other';
        const t = (a.targetResources || [])[0] || {};
        const role = kind === 'role' ? ((t.modifiedProperties || []).find((p) => /Role\.DisplayName/i.test(p.displayName)) || {}).newValue : '';
        const by = who(a.initiatedBy);
        // Whose account it's about: the target for role and password changes, the person who
        // did it for their own sign-in methods and app approvals.
        const user = kind === 'role' || kind === 'passwordReset' ? t.userPrincipalName || '' : by;
        return {
          at: toMs(a.activityDateTime),
          kind,
          user: String(user || '').toLowerCase(),
          by,
          what: kind === 'role' ? plainText(String(role || '').replace(/^"|"$/g, ''), 100) : kind === 'consent' ? plainText(t.displayName, 100) : '',
        };
      })
      .filter((a) => a.user)
      .sort((a, b) => b.at - a.at);
  });

  // Where people signed in from this week: a successful sign-in from a country the company
  // doesn't normally sign in from is a sign. Needs Entra ID P1.
  step('signInPlaces', 'Sign-in countries', async () => {
    const since = new Date(now - SIGNIN_DAYS * DAY).toISOString();
    const list = await graph.all(`auditLogs/signIns?$filter=createdDateTime ge ${since} and status/errorCode eq 0&$top=999`, { maxPages: 10 });
    const byCountry = new Map();
    const perUser = new Map();
    for (const s of list) {
      const c = s.location && s.location.countryOrRegion;
      const upn = String(s.userPrincipalName || '').toLowerCase();
      if (!c || !upn) continue;
      if (!byCountry.has(c)) byCountry.set(c, new Set());
      byCountry.get(c).add(upn);
      const k = `${upn}|${c}`;
      const at = toMs(s.createdDateTime);
      const e = perUser.get(k) || { upn, country: c, city: (s.location && s.location.city) || '', first: at, last: at, count: 0, ip: s.ipAddress || '', app: s.appDisplayName || '' };
      e.count++;
      e.first = Math.min(e.first, at);
      e.last = Math.max(e.last, at);
      perUser.set(k, e);
    }
    // Usual: the countries most of the company signs in from (at least a quarter of the people
    // seen, or the most common one), plus the company's own country.
    const people = new Set([...perUser.values()].map((e) => e.upn)).size;
    const ranked = [...byCountry.entries()].sort((a, b) => b[1].size - a[1].size);
    const usual = new Set(ranked.filter(([, s], i) => i === 0 || s.size >= Math.max(2, people / 4)).map(([c]) => c));
    const home = data.org && data.org.country;
    if (home) usual.add(home);
    data.threats.signIns = {
      days: SIGNIN_DAYS,
      count: list.length,
      capped: list.length >= 9990,
      usual: [...usual],
      unusual: [...perUser.values()].filter((e) => !usual.has(e.country)).sort((a, b) => b.last - a.last),
    };
  });

  step('sharing', 'SharePoint and OneDrive sharing', async () => {
    const s = await graph.get('admin/sharepoint/settings');
    data.sharing = {
      sharing: s.sharingCapability || '', // disabled, existingExternalUserSharingOnly, externalUserSharingOnly, externalUserAndGuestSharing
      domainMode: s.sharingDomainRestrictionMode || 'none', // none, allowList, blockList
      allowedDomains: Array.isArray(s.sharingAllowedDomainList) ? s.sharingAllowedDomainList.slice(0, 50) : [],
      blockedDomains: Array.isArray(s.sharingBlockedDomainList) ? s.sharingBlockedDomainList.slice(0, 50) : [],
      reshare: s.isResharingByExternalUsersEnabled == null ? null : !!s.isResharingByExternalUsersEnabled,
      matchInvited: s.isRequireAcceptingUserToMatchInvitedUserEnabled == null ? null : !!s.isRequireAcceptingUserToMatchInvitedUserEnabled,
      legacyAuth: s.isLegacyAuthProtocolsEnabled == null ? null : !!s.isLegacyAuthProtocolsEnabled,
      unmanagedSync: s.isUnmanagedSyncAppForTenantRestricted == null ? null : !s.isUnmanagedSyncAppForTenantRestricted,
      idleSignOut: s.idleSessionSignOut ? !!s.idleSessionSignOut.isEnabled : null,
      siteCreation: s.isSiteCreationEnabled == null ? null : !!s.isSiteCreationEnabled,
    };
  });

  // Inbox rules that send mail outside the company or hide it: the usual first move after a
  // mailbox is taken over. One Exchange call per mailbox.
  if (exchange) {
    step('inboxRules', 'Inbox rules', async () => {
      const boxes = (data.mailboxes || []).filter((m) => m.type === 'User' || m.type === 'Shared').slice(0, MAX_RULE_MAILBOXES);
      if (!boxes.length) {
        data.threats.inboxRules = [];
        return;
      }
      const out = [];
      let failed = 0;
      await mapLimit(boxes, 6, async (m) => {
        try {
          const rules = await exchange.run('Get-InboxRule', { Mailbox: m.address }, 'Name,Enabled,ForwardTo,RedirectTo,ForwardAsAttachmentTo,DeleteMessage,MoveToFolder,MarkAsRead,SubjectContainsWords,BodyContainsWords,SubjectOrBodyContainsWords,From');
          for (const r of rules) {
            out.push({
              mailbox: m.address,
              upn: String(m.upn || m.address).toLowerCase(),
              name: plainText(r.Name, 200),
              enabled: r.Enabled !== false,
              sendsTo: uniq([...listOf(r.ForwardTo), ...listOf(r.RedirectTo), ...listOf(r.ForwardAsAttachmentTo)]),
              deletes: !!r.DeleteMessage,
              moveTo: plainText(r.MoveToFolder, 200),
              markRead: !!r.MarkAsRead,
              words: uniq([...listOf(r.SubjectContainsWords), ...listOf(r.BodyContainsWords), ...listOf(r.SubjectOrBodyContainsWords)]).slice(0, 20),
              from: listOf(r.From).slice(0, 10),
            });
          }
        } catch (e) {
          if (e && e.code === 'NOT_RECORDED') throw e; // a rebuilt report from before 2.8.0
          failed++;
        }
      });
      data.threats.inboxRules = out;
      data.threats.inboxRulesChecked = boxes.length - failed;
      if (failed) note('inboxRules', `Inbox rules couldn't be read for ${failed} of ${boxes.length} mailboxes.`, 'error');
    });
  }
}

// Exchange gives a list, one value, or nothing; addresses look like "Name" [SMTP:x@y.com].
function listOf(v) {
  const arr = Array.isArray(v) ? v : v == null || v === '' ? [] : [v];
  return arr.map((x) => plainText(String(x), 300)).filter(Boolean);
}

module.exports = { threatSteps, AUDIT_DAYS, SIGNIN_DAYS };
