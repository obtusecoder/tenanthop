'use strict';
// A small summary of a tenant kept with each report (encrypted, like the report),
// so the next report can say what changed, and reports can be searched for a person.

const SNAP_VERSION = 1;
const { baseline } = require('./baseline');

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
  };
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
