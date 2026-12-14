'use strict';
// Steps that read Exchange Online: mailboxes, mail settings, rules and connectors, and mail checks of each domain.
// collect() (report/collect.js) calls this to add its steps, in order, then runs them all.

const { DAY, MAX_MAILBOX_STATS, asList, toBytes, toMs, uniq } = require('../util');
const { checkDomain } = require('../../mailcheck');
const { mapLimit } = require('../api');
const { plural } = require('../../words');

function exchangeSteps({ data, dns, exchange, exchangeError, note, now, step }) {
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
      if (failed) note('mailboxSizes', `Sizes could not be read for ${plural(failed, 'mailbox', 'mailboxes')}.`, 'error');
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
}

module.exports = { exchangeSteps };
