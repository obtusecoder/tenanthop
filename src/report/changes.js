'use strict';
// A small summary of a tenant kept with each report (encrypted, like the report),
// so the next report can say what changed, and reports can be searched for a person.

const SNAP_VERSION = 1;
const { baseline } = require('./baseline');
const { plural } = require('../words');

function snapshotOf(d) {
  const exchange = !d.notes.exchange && !d.notes.mailboxes;
  return {
    v: SNAP_VERSION,
    at: d.generatedAt,
    exchange,
    users: d.users.map((u) => ({ id: u.id, name: u.name, upn: u.upn, mail: u.mail, enabled: u.enabled, guest: u.guest, licences: u.licences })),
    admins: d.roles.flatMap((r) => r.members.map((m) => ({ role: r.name, id: m.id, name: m.name, upn: m.upn }))),
    licences: d.licences.map((l) => ({ name: l.name, total: l.total, used: l.used })),
    mailboxes: exchange ? d.mailboxes.map((m) => ({ address: m.address, name: m.name, type: m.type, forwardTo: m.forwardTo || '' })) : null,
    contacts: exchange ? d.contacts.map((c) => ({ name: c.name, address: c.address })) : null,
    groups: d.notes.groups ? null : d.groups.map((g) => g.name),
    devices: d.notes.devices ? null : d.devices.map((x) => x.name),
    mailDomains: d.domains.filter((x) => x.verified && x.services.includes('Email') && !x.isInitial).map((x) => x.name),
    dkim: d.dkim.map((k) => ({ domain: k.domain, enabled: k.on, selector1: k.selector1 || '', selector2: k.selector2 || '' })),
    // The security checks and Secure Score, so settings changes (fixed or new problems) show too.
    checks: baseline(d).map((b) => ({ id: b.id, label: b.label, status: b.status })),
    score: d.secureScore && d.secureScore.max > 0 ? Math.round((d.secureScore.current / d.secureScore.max) * 1000) / 10 : null,
    facts: factsOf(d),
  };
}

// ---- everything else the report reads, as comparable facts
// { section: { title, items: { key: { name, f: { label: value } } } } | null }
// A section is null when the report couldn't read it, so nothing is "removed" by a failed read.
// Left out on purpose: numbers that change by themselves (sign-in times, mailbox sizes,
// last seen, recent mail).
const FAILED = (d, ...keys) => keys.some((k) => d.notes && d.notes[k] && d.noteKinds && d.noteKinds[k] !== 'info');
const on = (b) => (b == null ? null : b ? 'on' : 'off');
const yes = (b) => (b == null ? null : b ? 'yes' : 'no');
const listOf = (a) => (Array.isArray(a) ? [...a].map(String).sort((x, y) => x.localeCompare(y)).join(', ') || 'none' : null);
const when = (ms) => (ms ? new Date(ms).toISOString().slice(0, 10) : null);

function section(title, list, keyOf, nameOf, fieldsOf) {
  const items = {};
  for (const x of list || []) {
    const k = String(keyOf(x) || '').toLowerCase();
    if (!k || items[k]) continue;
    items[k] = { name: nameOf(x), f: fieldsOf(x) };
  }
  return { title, items };
}

function factsOf(d) {
  const F = {};
  const exchange = !(d.notes && d.notes.exchange);
  F.org = !d.org || FAILED(d, 'org')
    ? null
    : section('Organisation details', [d.org], () => 'org', () => 'Organisation', (o) => ({ name: o.name, country: o.country, address: o.address, phone: o.phone, 'technical contacts': listOf(o.techContacts), 'directory sync': on(o.dirSync) }));
  F.domains = FAILED(d, 'org') ? null : section('Domains', d.domains, (x) => x.name, (x) => x.name, (x) => ({ verified: yes(x.verified), default: yes(x.isDefault), type: x.type, 'used for': listOf(x.services) }));
  F.users = FAILED(d, 'users')
    ? null
    : section('User details', d.users, (u) => u.id || u.upn, (u) => u.name, (u) => ({
        name: u.name,
        'sign-in name': u.upn,
        email: u.mail,
        'job title': u.jobTitle,
        department: u.department,
        type: u.guest ? 'guest' : 'member',
        'synced from on-premises': yes(u.synced),
        'password last changed': when(u.passwordChanged),
        'MFA methods': u.mfa ? listOf(u.mfa.methods) : null,
      }));
  F.licenceSubs = FAILED(d, 'licences', 'renewals')
    ? null
    : section('Licence subscriptions', (d.licences || []).filter((l) => Array.isArray(l.subs)), (l) => l.code || l.name, (l) => l.name, (l) => ({
        subscriptions: l.subs
          .filter((x) => !x.ended)
          .map((x) => `${plural(x.seats, 'seat')}${x.next ? ` to ${when(x.next)}` : ''}${x.trial ? ' (trial)' : ''}`)
          .sort()
          .join(', ') || 'none in use',
        status: l.subStatus || null,
      }));
  // Billing: who's billed, the cards on file (type and last 4 only) and auto-renew per subscription.
  const bill = d.billing && !d.billing.why ? d.billing : null;
  F.billing = !bill
    ? null
    : section('Billing', bill.profiles, (p) => p.id || p.name, (p) => p.name, (p) => ({
        'billed to': p.billTo || null,
        cards: p.cardsWhy ? null : listOf(p.cards.map((c) => `${c.brand || c.kind || 'card'}${c.last4 ? ` ending ${c.last4}` : ''}`)),
      }));
  F.autoRenew = !bill
    ? null
    : section('Auto-renew', bill.subs.filter((x) => !/^(deleted|cancelled)$/i.test(x.status)), (x) => x.id || `${x.name}|${x.termEnd}`, (x) => `${x.name}${x.seats != null ? ` (${plural(x.seats, 'seat')})` : ''}`, (x) => ({
        'auto-renew': x.autoRenew == null ? null : x.autoRenew ? 'on' : 'off',
        'term ends': when(x.termEnd),
        'billing profile': x.profile || null,
      }));
  F.groups = FAILED(d, 'groups') ? null : section('Group details', d.groups, (g) => g.id || g.name, (g) => g.name, (g) => ({ name: g.name, type: g.type, email: g.mail, visibility: g.visibility, dynamic: yes(g.dynamic), members: g.members == null ? null : String(g.members) }));
  F.devices = FAILED(d, 'devices') ? null : section('Device details', d.devices, (x) => `${x.name}|${x.registered || ''}`, (x) => x.name, (x) => ({ system: [x.os, x.osVersion].filter(Boolean).join(' ') || null, joined: x.join, compliant: yes(x.compliant), managed: yes(x.managed), enabled: yes(x.enabled) }));
  F.intune = FAILED(d, 'intune') ? null : section('Intune devices', d.managedDevices, (x) => `${x.name}|${x.serial || x.user || ''}`, (x) => `${x.name}${x.user ? ` (${x.user})` : ''}`, (x) => ({ system: [x.os, x.osVersion].filter(Boolean).join(' ') || null, compliance: x.compliance || null, user: x.user || null }));
  F.ca = !d.security || d.security.caPolicies == null ? null : section('Conditional Access policies', d.security.caPolicies, (p) => p.name, (p) => p.name, (p) => ({ state: p.state, changed: when(p.modified) }));
  F.security = !d.security || FAILED(d, 'security')
    ? null
    : section('Security settings', [d.security], () => 'security', () => 'Tenant', (x) => ({ 'security defaults': on(x.securityDefaults), 'users can approve apps': x.appConsent == null ? null : { all: 'any app', low: 'low-risk only', none: 'no' }[x.appConsent] || x.appConsent, 'can invite guests': x.guestInvites || null }));
  if (exchange) {
    F.mailboxes = FAILED(d, 'mailboxes')
      ? null
      : section('Mailbox settings', d.mailboxes, (m) => m.address, (m) => m.name, (m) => ({
          name: m.name,
          type: m.type,
          'hidden from address book': yes(m.hidden),
          'litigation hold': on(m.litigationHold),
          archive: on(m.archive),
          quota: m.quota || null,
          'other addresses': listOf(m.aliases),
          'keep a copy when forwarding': m.forwardTo ? yes(m.keepCopy) : null,
          'Outlook (MAPI)': m.protocols ? on(m.protocols.outlook) : null,
          'Outlook on the web': m.protocols ? on(m.protocols.web) : null,
          'phones (ActiveSync)': m.protocols ? on(m.protocols.mobile) : null,
          POP: m.protocols ? on(m.protocols.pop) : null,
          IMAP: m.protocols ? on(m.protocols.imap) : null,
          'SMTP AUTH': m.protocols ? (m.protocols.smtpAuth == null ? 'organisation setting' : on(m.protocols.smtpAuth)) : null,
          'full access': m.fullAccess ? listOf(m.fullAccess) : null,
        }));
    F.mailUsers = FAILED(d, 'contacts') ? null : section('Mail users', d.mailUsers, (x) => x.upn || x.address, (x) => x.name, (x) => ({ name: x.name, address: x.address }));
    F.contactDetails = FAILED(d, 'contacts') ? null : section('Contact details', d.contacts, (x) => x.address || x.name, (x) => x.name, (x) => ({ name: x.name, hidden: yes(x.hidden) }));
    F.mobile = FAILED(d, 'mobile') ? null : section('Phones and tablets', d.mobileDevices, (x) => `${x.user}|${x.name}|${x.firstSync || ''}`, (x) => `${x.name} (${x.user})`, (x) => ({ access: x.access || null, system: x.os || null, app: x.app || null }));
    F.rules = FAILED(d, 'mailflow') ? null : section('Mail flow rules', d.transportRules, (x) => x.name, (x) => x.name, (x) => ({ state: on(x.on), priority: String(x.priority), mode: x.mode || null, what: x.description || null }));
    F.inbound = FAILED(d, 'mailflow') ? null : section('Inbound connectors', d.inboundConnectors, (x) => x.name, (x) => x.name, (x) => ({ state: on(x.on), type: x.type || null, from: x.from || null, 'requires TLS': yes(x.tls) }));
    F.outbound = FAILED(d, 'mailflow') ? null : section('Outbound connectors', d.outboundConnectors, (x) => x.name, (x) => x.name, (x) => ({ state: on(x.on), type: x.type || null, to: x.to || null, via: x.via || null, TLS: x.tls || null }));
    F.dkimCfg = FAILED(d, 'dkim') ? null : section('DKIM signing', d.dkim, (x) => x.domain, (x) => x.domain, (x) => ({ signing: on(x.on), status: x.status || null }));
    F.exchange = !d.mailSettings || FAILED(d, 'mailSettings')
      ? null
      : section('Exchange settings', [d.mailSettings], () => 'exchange', () => 'Organisation', (x) => ({ 'mailbox auditing': on(x.auditOn), 'audit log': on(x.unifiedAudit), 'modern authentication': on(x.modernAuth), 'SMTP AUTH for everyone': x.smtpAuthOff == null ? null : x.smtpAuthOff ? 'off' : 'on' }));
  }
  F.mailDns = !Array.isArray(d.mailChecks) || !d.mailChecks.length || FAILED(d, 'mailChecks')
    ? null
    : section('Mail DNS (SPF, DKIM, DMARC, MX)', d.mailChecks, (m) => m.domain, (m) => m.domain, (m) => ({
        result: m.status === 'OK' ? 'fine' : m.status === 'WARN' ? 'could be better' : m.status === 'FIX' ? 'needs fixing' : m.status || null,
        SPF: m.spf ? m.spf.record || 'none' : null,
        DMARC: m.dmarc ? m.dmarc.record || 'none' : null,
        MX: m.mx ? listOf(m.mx.hosts) : null,
      }));
  return F;
}

// Sections the older, specific comparison already lists additions and removals for.
const ADD_REMOVE_DONE = new Set(['users', 'groups', 'devices', 'mailboxes']);

function diffFacts(prev, cur) {
  const out = [];
  if (!prev || !cur) return out;
  for (const [k, c] of Object.entries(cur)) {
    const p = prev[k];
    if (!p || !c) continue; // not read in one of the two reports
    const lines = [];
    if (!ADD_REMOVE_DONE.has(k)) {
      for (const [key, x] of Object.entries(c.items)) if (!p.items[key]) lines.push(`Added: ${x.name}`);
      for (const [key, x] of Object.entries(p.items)) if (!c.items[key]) lines.push(`Removed: ${x.name}`);
    }
    for (const [key, x] of Object.entries(c.items)) {
      const was = p.items[key];
      if (!was) continue;
      for (const [label, v] of Object.entries(x.f)) {
        const before = was.f[label];
        if (v == null || before == null || String(v) === String(before)) continue;
        lines.push(label === 'password last changed' ? `${x.name}: password changed` : `${x.name}: ${label} ${before} → ${v}`);
      }
    }
    if (lines.length) out.push({ title: c.title, items: lines });
  }
  return out;
}

const key = (s) => String(s || '').toLowerCase();

function added(before, after, k) {
  const had = new Set(before.map(k));
  return after.filter((x) => !had.has(k(x)));
}

/**
 * What changed between two snapshots, as groups of plain-English lines.
 * @returns {null | {since, groups: [{title, items: string[]}], count}}
 */
// before: { checks, score } from the previous report's summary, for reports made before the
// snapshot kept them.
function diff(prev, cur, before = {}) {
  if (!prev || prev.v !== SNAP_VERSION || !cur) return null;
  const groups = [];
  // Changes that are often the sign of an account someone else got into: worth looking at today.
  const urgent = [];
  const own = new Set((cur.mailDomains || []).map(key));
  const outside = (addr) => {
    const dom = key(String(addr).split('@')[1]);
    return !!dom && own.size > 0 && !own.has(dom) && !/\.onmicrosoft\.com$/.test(dom);
  };
  const push = (title, items) => {
    if (items.length) groups.push({ title, items });
  };

  // Users
  const uKey = (u) => u.id || key(u.upn);
  const prevUsers = new Map(prev.users.map((u) => [uKey(u), u]));
  const newUsers = added(prev.users, cur.users, uKey);
  const goneUsers = added(cur.users, prev.users, uKey);
  push('New users', newUsers.map((u) => `${u.name}${u.guest ? ' (guest)' : ''} – ${u.upn}`));
  push('Users removed', goneUsers.map((u) => `${u.name}${u.guest ? ' (guest)' : ''} – ${u.upn}`));
  const blocked = [];
  const unblocked = [];
  const licenceChanges = [];
  for (const u of cur.users) {
    const p = prevUsers.get(uKey(u));
    if (!p) continue;
    if (p.enabled && !u.enabled) blocked.push(u.name);
    if (!p.enabled && u.enabled) unblocked.push(u.name);
    const plus = u.licences.filter((l) => !p.licences.includes(l));
    const minus = p.licences.filter((l) => !u.licences.includes(l));
    if (plus.length || minus.length) {
      licenceChanges.push(`${u.name}: ${[...plus.map((l) => `+ ${l}`), ...minus.map((l) => `− ${l}`)].join(', ')}`);
    }
  }
  push('Blocked from signing in', blocked);
  push('Allowed to sign in again', unblocked);
  push('Licence changes for users', licenceChanges);

  // Admins
  const aKey = (a) => `${a.role}|${a.id || key(a.upn) || key(a.name)}`;
  const newAdmins = added(prev.admins, cur.admins, aKey);
  push('New admin roles', newAdmins.map((a) => `${a.name} – ${a.role}`));
  for (const a of newAdmins) if (/^(Global|Privileged Role|Privileged Authentication|Exchange|Security|User) Administrator$/i.test(a.role)) urgent.push(`New ${a.role}: ${a.name}`);
  push('Admin roles removed', added(cur.admins, prev.admins, aKey).map((a) => `${a.name} – ${a.role}`));

  // Licences owned
  const prevLic = new Map(prev.licences.map((l) => [l.name, l]));
  const lic = [];
  for (const l of cur.licences) {
    const p = prevLic.get(l.name);
    if (!p) lic.push(`${l.name}: new, ${l.total} owned`);
    else if (p.total !== l.total) lic.push(`${l.name}: ${p.total} → ${l.total} owned`);
  }
  for (const p of prev.licences) if (!cur.licences.some((l) => l.name === p.name)) lic.push(`${p.name}: no longer owned`);
  push('Licences bought or removed', lic);

  // Mailboxes (only when both reports could read Exchange)
  if (prev.mailboxes && cur.mailboxes) {
    const mKey = (m) => key(m.address);
    push('New mailboxes', added(prev.mailboxes, cur.mailboxes, mKey).map((m) => `${m.name} – ${m.address} (${m.type.toLowerCase()})`));
    push('Mailboxes removed', added(cur.mailboxes, prev.mailboxes, mKey).map((m) => `${m.name} – ${m.address}`));
    const prevMb = new Map(prev.mailboxes.map((m) => [mKey(m), m]));
    const fwd = [];
    for (const m of cur.mailboxes) {
      const p = prevMb.get(mKey(m));
      if (!p || key(p.forwardTo) === key(m.forwardTo)) continue;
      if (m.forwardTo && outside(m.forwardTo)) urgent.push(`${m.name} now forwards mail outside, to ${m.forwardTo}`);
      if (m.forwardTo && !p.forwardTo) fwd.push(`${m.name} now forwards to ${m.forwardTo}`);
      else if (!m.forwardTo) fwd.push(`${m.name} stopped forwarding to ${p.forwardTo}`);
      else fwd.push(`${m.name} now forwards to ${m.forwardTo} (was ${p.forwardTo})`);
    }
    for (const m of cur.mailboxes) {
      if (prevMb.has(mKey(m)) || !m.forwardTo) continue;
      fwd.push(`${m.name} (new) forwards to ${m.forwardTo}`);
      if (outside(m.forwardTo)) urgent.push(`New mailbox ${m.name} forwards mail outside, to ${m.forwardTo}`);
    }
    push('Mail forwarding', fwd);
  }

  if (prev.groups && cur.groups) {
    push('New groups', added(prev.groups, cur.groups, key));
    push('Groups removed', added(cur.groups, prev.groups, key));
  }
  if (prev.devices && cur.devices) {
    push('New devices', added(prev.devices, cur.devices, key));
    push('Devices removed', added(cur.devices, prev.devices, key));
  }

  // Security checks: fixed, better, worse or new problems (results the report couldn't read are skipped).
  const RANK = { ok: 0, warn: 1, bad: 2 };
  const WORD = { ok: 'fine', warn: 'could be better', bad: 'needs fixing' };
  const was = new Map((prev.checks || before.checks || []).filter((c) => c.status in RANK).map((c) => [c.id, c]));
  const fixed = [];
  const better = [];
  const worse = [];
  for (const c of cur.checks || []) {
    const p = was.get(c.id);
    if (!p || !(c.status in RANK) || p.status === c.status) continue;
    const line = `${c.label}: was ${WORD[p.status]}, now ${WORD[c.status]}`;
    if (c.status === 'ok') fixed.push(line);
    else if (RANK[c.status] < RANK[p.status]) better.push(line);
    else worse.push(line);
  }
  push('Security checks fixed', fixed);
  push('Security checks better', better);
  push('New or worse security problems', worse);
  const before2 = prev.score != null ? prev.score : before.score;
  if (before2 != null && cur.score != null && Math.abs(cur.score - before2) >= 1) {
    push('Secure Score', [`${before2}% → ${cur.score}% (${cur.score > before2 ? 'up' : 'down'} ${Math.round(Math.abs(cur.score - before2) * 10) / 10} points)`]);
  }

  // Everything else the report reads.
  for (const g of diffFacts(prev.facts, cur.facts)) push(g.title, g.items);

  return { since: prev.at, groups, urgent, count: groups.reduce((n, g) => n + g.items.length, 0) };
}

/**
 * People and mailboxes in a snapshot that match a search (name or address).
 * @returns [{kind, name, address, id?}]  id: the Entra user id, for users and guests
 */
function findIn(snap, query, limit = 20) {
  const q = key(query).trim();
  if (q.length < 2 || !snap) return [];
  const out = [];
  const seen = new Set();
  const add = (kind, name, address, id = '') => {
    const k = `${key(name)}|${key(address)}`;
    if (seen.has(k) || out.length >= limit) return;
    if (!key(name).includes(q) && !key(address).includes(q)) return;
    seen.add(k);
    out.push({ kind, name: name || '', address: address || '', ...(id ? { id } : {}) });
  };
  for (const u of snap.users || []) {
    add(u.guest ? 'Guest' : u.enabled ? 'User' : 'User (blocked)', u.name, u.upn, u.id);
    if (u.mail && key(u.mail) !== key(u.upn)) add(u.guest ? 'Guest' : 'User', u.name, u.mail, u.id);
  }
  for (const m of snap.mailboxes || []) if (m.type !== 'User') add(`${m.type} mailbox`, m.name, m.address);
  for (const c of snap.contacts || []) add('Contact', c.name, c.address);
  return out;
}

module.exports = { snapshotOf, diff, findIn, SNAP_VERSION };
