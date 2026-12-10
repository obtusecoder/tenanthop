'use strict';
// The vault: where tenant logins live.
//
// Two files are kept in the app's data folder:
//   keyfile.json  - the random 256-bit "data key", itself locked either by the
//                   operating system (Windows DPAPI / Linux keyring) or by an
//                   app password you choose.
//   vault.dat     - every tenant entry (name, domain, email, password, tags,
//                   notes), encrypted as one block with the data key.
// Nothing is ever written to disk unencrypted.

const fs = require('fs');
const path = require('path');
const c = require('./crypto');
const { parseCSV, escapeCell, unguard } = require('./csv');

const BIN_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const EXPORT_FORMAT = 'tenanthop-export';
const CSV_COLUMNS = ['name', 'domain', 'otherDomains', 'tenantId', 'email', 'password', 'tags', 'notes', 'startUrl', 'favourite', 'allowPasskeys', 'pinNotes'];
const ACTIVITY_KEEP_DAYS = 365;
const ACTIVITY_MAX = 20000;
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DEFAULT_START_URL = 'https://admin.microsoft.com/';

function writeFileAtomic(file, contents) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, contents, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

function cleanText(v, max = 500) {
  return String(v ?? '').trim().slice(0, max);
}

function cleanTags(v) {
  const list = Array.isArray(v) ? v : String(v ?? '').split(/[;,|]/);
  const seen = new Set();
  const out = [];
  for (const t of list) {
    const tag = cleanText(t, 40);
    if (tag && !seen.has(tag.toLowerCase())) {
      seen.add(tag.toLowerCase());
      out.push(tag);
    }
  }
  return out;
}

// Security checks accepted for a tenant (a known exception, with why): { checkId: { note, at } }
function cleanAccepted(v) {
  const out = {};
  if (!v || typeof v !== 'object') return out;
  for (const [k, x] of Object.entries(v).slice(0, 50)) {
    if (!/^[a-zA-Z]{1,30}$/.test(k) || !x || typeof x !== 'object') continue;
    out[k] = { note: cleanText(x.note, 300), at: Number.isFinite(Number(x.at)) ? Number(x.at) : Date.now() };
  }
  return out;
}

function cleanDomainName(v) {
  let d = String(v ?? '').trim().toLowerCase();
  if (d.includes('@')) d = d.split('@').pop();
  return d.replace(/^https?:\/\//, '').split(/[/?#\s]/)[0].replace(/\.$/, '').slice(0, 255);
}

// The tenant's other domains (the main one is kept separately): cleaned, no repeats.
function cleanDomainList(v, main = '') {
  const list = Array.isArray(v) ? v : String(v ?? '').split(/[,;\s]+/);
  const out = [];
  for (const item of list) {
    const d = cleanDomainName(item);
    if (d && d !== main && !out.includes(d)) out.push(d);
  }
  return out.slice(0, 50);
}

function cleanUrl(v) {
  const s = cleanText(v, 1000);
  if (!s) return '';
  try {
    const u = new URL(s);
    return u.protocol === 'https:' ? u.toString() : '';
  } catch {
    return '';
  }
}

function cleanGuid(v) {
  const g = String(v ?? '').trim().toLowerCase();
  return GUID.test(g) ? g : '';
}

// true/false, also from spreadsheet cells like "yes", "1", "TRUE".
function yes(v) {
  return v === true || /^(true|yes|y|1|on)$/i.test(String(v ?? '').trim());
}

const METHODS = ['password', 'passkey'];
const MAX_ACCOUNTS = 10;

function publicAccount(a) {
  const { password, ...rest } = a;
  return { ...rest, hasPassword: !!password };
}

function publicView(t) {
  // What the list screen gets: everything except the passwords themselves.
  const { password, accounts, ...rest } = t;
  return { ...rest, hasPassword: !!password, accounts: (accounts || []).map(publicAccount) };
}

/**
 * One sign-in account of a tenant (global admin, break-glass, a shared mailbox login...).
 *   method: 'password' - TenantHop types the email and password
 *           'passkey'  - TenantHop types the email only and lets Windows offer the passkey
 *   pwSince: when the saved password was last set; pwExact false = it is at least that old
 *            (saved before TenantHop kept track, or imported)
 * @param {object} a    what came in
 * @param {object} old  the same account as it was saved, if any
 */
function cleanAccount(a, old = {}, { now = Date.now(), imported = false } = {}) {
  const password = a.password !== undefined ? String(a.password) : old.password || '';
  const changed = password !== (old.password || '');
  let pwSince = old.pwSince ?? null;
  let pwExact = old.pwExact ?? true;
  if (imported) {
    pwSince = password ? (Number.isFinite(a.pwSince) && a.pwSince > 0 && a.pwSince <= now ? a.pwSince : now) : null;
    pwExact = password && Number.isFinite(a.pwSince) ? a.pwExact !== false : false;
  } else if (changed || (password && !pwSince)) {
    pwSince = password ? now : null;
    pwExact = true;
  }
  return {
    id: old.id || c.newId(),
    label: cleanText(a.label !== undefined ? a.label : old.label, 60),
    email: cleanText(a.email !== undefined ? a.email : old.email, 320),
    password,
    method: METHODS.includes(a.method) ? a.method : METHODS.includes(old.method) ? old.method : 'password',
    allowPasskeys: a.allowPasskeys !== undefined ? yes(a.allowPasskeys) : !!old.allowPasskeys,
    pwSince,
    pwExact,
  };
}

// The whole list, as sent by the editor: accounts keep their id (and password age) when they
// were already saved; anything else becomes a new account. The first one is the main account.
function cleanAccounts(list, oldList = [], opts = {}) {
  const byId = new Map(oldList.map((a) => [a.id, a]));
  const out = [];
  for (const a of Array.isArray(list) ? list : []) {
    if (!a || typeof a !== 'object') continue;
    const old = (!opts.imported && byId.get(a.id)) || {};
    byId.delete(a.id);
    const acc = cleanAccount(a, old, opts);
    if (!acc.email && !acc.password && !acc.label) continue; // an empty row
    out.push(acc);
  }
  return out.slice(0, MAX_ACCOUNTS);
}

// The website saved with a password manager login, as a tenant domain. Microsoft's own sign-in
// and admin sites say nothing about the tenant, so they give none.
const MICROSOFT_HOST = /(^|\.)(microsoftonline\.com|microsoft\.com|office\.com|office365\.com|live\.com|microsoft365\.com|azure\.com|windows\.net|sharepoint\.com|outlook\.com|cloud\.microsoft)$/i;

function domainFromUri(uri) {
  const first = String(uri || '').split(/[\s,]+/)[0];
  if (!first) return '';
  // Only websites: not phone apps (androidapp://, iosapp://) or other kinds of address.
  if (/^[a-z][a-z0-9+.-]*:/i.test(first) && !/^https?:\/\//i.test(first)) return '';
  let host = '';
  try {
    host = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(first) ? first : `https://${first}`).hostname.toLowerCase();
  } catch {
    return '';
  }
  if (!host.includes('.') || MICROSOFT_HOST.test(host) || /^\d+(\.\d+){3}$/.test(host)) return '';
  return host.replace(/^www\./, '');
}

class Vault {
  /**
   * @param {object} opts
   * @param {string} opts.dir  folder for keyfile.json and vault.dat
   * @param {object} opts.os   { available():bool, protect(buf):string, unprotect(string):buf }
   */
  constructor({ dir, os }) {
    this.dir = dir;
    this.os = os;
    this.keyFile = path.join(dir, 'keyfile.json');
    this.vaultFile = path.join(dir, 'vault.dat');
    this.key = null;
    this.data = null;
  }

  // ---------- setup / lock ----------

  exists() {
    return fs.existsSync(this.keyFile) && fs.existsSync(this.vaultFile);
  }

  readKeyFile() {
    return JSON.parse(fs.readFileSync(this.keyFile, 'utf8'));
  }

  needsPassword() {
    return this.readKeyFile().mode === 'password';
  }

  get isUnlocked() {
    return !!this.key && !!this.data;
  }

  create({ password } = {}) {
    fs.mkdirSync(this.dir, { recursive: true });
    if (this.exists()) throw new Error('VAULT_EXISTS');
    if (!password && !this.os.available()) throw new Error('PASSWORD_REQUIRED');
    this.key = c.randomKey();
    this.data = { v: 1, tenants: [] };
    this.writeKeyFile(password);
    this.save();
  }

  writeKeyFile(password) {
    const kf = password
      ? { v: 1, mode: 'password', pw: c.passwordEncrypt(this.key, password) }
      : { v: 1, mode: 'os', os: this.os.protect(this.key) };
    fs.mkdirSync(this.dir, { recursive: true });
    writeFileAtomic(this.keyFile, JSON.stringify(kf, null, 2));
  }

  unlock(password) {
    const kf = this.readKeyFile();
    let key;
    if (kf.mode === 'password') {
      if (!password) throw new Error('PASSWORD_REQUIRED');
      key = c.passwordDecrypt(kf.pw, password);
    } else {
      key = this.os.unprotect(kf.os);
    }
    const blob = JSON.parse(fs.readFileSync(this.vaultFile, 'utf8'));
    let data;
    try {
      data = c.decryptJSON(blob, key);
    } catch (e) {
      throw new Error(kf.mode === 'os' ? 'OS_KEY_MISMATCH' : e.message);
    }
    if (!data || !Array.isArray(data.tenants)) throw new Error('CORRUPT_DATA');
    this.key = key;
    this.data = data;
    this.purgeExpired();
    this.migrate();
  }

  lock() {
    if (this.key) this.key.fill(0);
    this.key = null;
    this.data = null;
  }

  // Turn the app password on, change it, or turn it off (password = null).
  setAppPassword(newPassword, currentPassword) {
    this.requireUnlocked();
    if (this.needsPassword()) {
      // Prove the current password before changing anything.
      c.passwordDecrypt(this.readKeyFile().pw, currentPassword || '');
    }
    if (!newPassword && !this.os.available()) throw new Error('PASSWORD_REQUIRED');
    this.writeKeyFile(newPassword || null);
  }

  save() {
    this.requireUnlocked();
    writeFileAtomic(this.vaultFile, JSON.stringify(c.encryptJSON(this.data, this.key)));
  }

  requireUnlocked() {
    if (!this.key || !this.data) throw new Error('LOCKED');
  }

  // ---------- tenants ----------

  sanitise(input, existing = {}, opts = {}) {
    const name = cleanText(input.name ?? existing.name, 120);
    if (!name) throw new Error('NAME_REQUIRED');
    const domain = cleanText(input.domain ?? existing.domain, 255).toLowerCase();
    const accounts = this.accountsFrom(input, existing, opts);
    const main = accounts[0] || null;
    return {
      name,
      domain, // the main domain
      otherDomains: cleanDomainList(input.otherDomains !== undefined ? input.otherDomains : existing.otherDomains || [], domain),
      accounts,
      // The main account's email and password, kept here too for lookups, search and exports.
      email: main ? main.email : '',
      password: main ? main.password : '',
      tags: cleanTags(input.tags ?? existing.tags),
      notes: String(input.notes ?? existing.notes ?? '').slice(0, 20000),
      startUrl: input.startUrl !== undefined ? cleanUrl(input.startUrl) : existing.startUrl || '',
      tenantId: input.tenantId !== undefined ? cleanGuid(input.tenantId) : existing.tenantId || '',
      favourite: input.favourite !== undefined ? yes(input.favourite) : !!existing.favourite,
      allowPasskeys: main ? main.allowPasskeys : input.allowPasskeys !== undefined ? yes(input.allowPasskeys) : !!existing.allowPasskeys,
      pinNotes: input.pinNotes !== undefined ? yes(input.pinNotes) : !!existing.pinNotes,
      accepted: cleanAccepted(input.accepted !== undefined ? input.accepted : existing.accepted),
    };
  }

  // Accounts from an edit. Callers that only know one login (CSV import, older code) send
  // email / password / allowPasskeys, which change the main account.
  accountsFrom(input, existing, opts) {
    const now = opts.now || Date.now();
    if (input.accounts !== undefined) return cleanAccounts(input.accounts, existing.accounts || [], { ...opts, now });
    const accounts = (existing.accounts || []).map((a) => ({ ...a }));
    const legacy = ['email', 'password', 'allowPasskeys'].some((k) => input[k] !== undefined);
    if (!legacy) return accounts;
    const pick = (k, fallback) => (input[k] !== undefined ? input[k] : fallback);
    if (accounts.length) {
      const m = accounts[0];
      accounts[0] = cleanAccount({ ...m, email: pick('email', m.email), password: pick('password', m.password), allowPasskeys: pick('allowPasskeys', m.allowPasskeys) }, m, { ...opts, now });
    } else if (cleanText(input.email) || input.password) {
      accounts.push(cleanAccount({ email: input.email, password: input.password, allowPasskeys: input.allowPasskeys }, {}, { ...opts, now }));
    }
    return accounts;
  }

  // Tenants saved before 1.5.0 had one email and password. They become the main account.
  migrate() {
    let changed = false;
    for (const t of this.data.tenants) {
      if (Array.isArray(t.accounts)) continue;
      changed = true;
      t.accounts = [];
      if (t.email || t.password) {
        t.accounts.push({
          id: c.newId(),
          label: '',
          email: t.email || '',
          password: t.password || '',
          method: 'password',
          allowPasskeys: !!t.allowPasskeys,
          // The password was set no later than the last edit, so it is at least that old.
          pwSince: t.password ? t.updatedAt || t.createdAt || Date.now() : null,
          pwExact: false,
        });
      }
    }
    if (changed) this.save();
  }

  // One account of a tenant (full, with its password). No id: the main account.
  account(tenantId, accountId) {
    const t = this.find(tenantId);
    const list = t.accounts || [];
    const a = accountId ? list.find((x) => x.id === accountId) : list[0];
    if (accountId && !a) throw new Error('ACCOUNT_NOT_FOUND');
    return a ? { ...a } : null;
  }

  // "Password changed?": saves a new password for one account.
  setAccountPassword(tenantId, accountId, password) {
    const t = this.find(tenantId);
    const i = (t.accounts || []).findIndex((x) => x.id === accountId);
    if (i < 0) throw new Error('ACCOUNT_NOT_FOUND');
    if (!String(password || '')) throw new Error('PASSWORD_REQUIRED');
    const accounts = t.accounts.map((a) => ({ ...a }));
    accounts[i].password = String(password);
    return this.update(tenantId, { accounts });
  }

  list() {
    this.requireUnlocked();
    return this.data.tenants.filter((t) => !t.deletedAt).map(publicView);
  }

  listDeleted() {
    this.requireUnlocked();
    return this.data.tenants
      .filter((t) => t.deletedAt)
      .map((t) => ({ ...publicView(t), purgeAt: t.deletedAt + BIN_DAYS * DAY_MS }));
  }

  find(id) {
    this.requireUnlocked();
    const t = this.data.tenants.find((x) => x.id === id);
    if (!t) throw new Error('NOT_FOUND');
    return t;
  }

  // Full entry including the password (used for editing and logging in).
  get(id) {
    const t = this.find(id);
    return { ...t, accounts: (t.accounts || []).map((a) => ({ ...a })) };
  }

  add(input) {
    this.requireUnlocked();
    const now = Date.now();
    const t = { id: c.newId(), ...this.sanitise(input), createdAt: now, updatedAt: now, lastUsedAt: null, deletedAt: null };
    this.data.tenants.push(t);
    this.save();
    return publicView(t);
  }

  update(id, input) {
    const t = this.find(id);
    Object.assign(t, this.sanitise(input, t), { updatedAt: Date.now() });
    this.save();
    return publicView(t);
  }

  // Accepts a security check for a tenant (note given) or takes the acceptance back (note null).
  setAccepted(id, checkId, note) {
    const t = this.find(id);
    if (!/^[a-zA-Z]{1,30}$/.test(String(checkId))) throw new Error('BAD_INPUT');
    const accepted = { ...(t.accepted || {}) };
    if (note == null) delete accepted[checkId];
    else accepted[checkId] = { note: cleanText(note, 300), at: Date.now() };
    t.accepted = cleanAccepted(accepted);
    t.updatedAt = Date.now();
    this.save();
    return publicView(t);
  }

  touch(id) {
    const t = this.find(id);
    t.lastUsedAt = Date.now();
    this.save();
  }

  remove(id) {
    const t = this.find(id);
    t.deletedAt = Date.now();
    this.save();
  }

  restore(id) {
    const t = this.find(id);
    t.deletedAt = null;
    this.save();
  }

  purge(id) {
    this.find(id);
    this.data.tenants = this.data.tenants.filter((t) => t.id !== id);
    this.save();
  }

  emptyBin() {
    this.requireUnlocked();
    const before = this.data.tenants.length;
    this.data.tenants = this.data.tenants.filter((t) => !t.deletedAt);
    if (this.data.tenants.length !== before) this.save();
  }

  purgeExpired(now = Date.now()) {
    const before = this.data.tenants.length;
    this.data.tenants = this.data.tenants.filter((t) => !t.deletedAt || now - t.deletedAt < BIN_DAYS * DAY_MS);
    if (this.data.tenants.length !== before) this.save();
  }

  // ---------- activity log ----------
  // One entry per tenant session: when you opened it and when its last tab closed.
  // Kept inside the encrypted vault, for a year at most.

  activityList() {
    this.requireUnlocked();
    if (!Array.isArray(this.data.activity)) this.data.activity = [];
    return this.data.activity;
  }

  activityStart(tenantId, name, now = Date.now()) {
    const list = this.activityList();
    const entry = { id: c.newId(), tenantId, name: String(name || ''), start: now, end: null };
    list.push(entry);
    this.pruneActivity(now);
    this.save();
    return entry.id;
  }

  // What a PowerShell job did, from its log: [{ at, kind, text }] (kind: start, done, skipped,
  // failed, looked, finished). The session ends at its last line.
  activitySetLog(id, lines) {
    const e = this.activityList().find((x) => x.id === id);
    if (!e || !Array.isArray(lines)) return false;
    const KINDS = new Set(['start', 'done', 'skipped', 'failed', 'looked', 'finished']);
    e.log = lines
      .filter((l) => l && KINDS.has(l.kind))
      .slice(0, 300)
      .map((l) => ({ at: Number(l.at) || e.start, kind: l.kind, text: String(l.text || '').slice(0, 400) }));
    const last = Math.max(...e.log.map((l) => l.at), e.start);
    e.end = Math.max(e.start, last);
    this.save();
    return true;
  }

  activityEnd(id, now = Date.now()) {
    const e = this.activityList().find((x) => x.id === id);
    if (!e || e.end) return false;
    e.end = Math.max(e.start, now);
    this.save();
    return true;
  }

  // Sessions still marked open when TenantHop starts (it crashed or was killed):
  // their end time can't be known, so they are flagged rather than guessed.
  closeDanglingActivity(open = new Set()) {
    let changed = false;
    for (const e of this.activityList()) {
      if (!e.end && !e.unknownEnd && !open.has(e.id)) {
        e.unknownEnd = true;
        changed = true;
      }
    }
    if (changed) this.save();
  }

  pruneActivity(now = Date.now()) {
    const list = this.activityList();
    const keep = list.filter((e) => now - e.start < ACTIVITY_KEEP_DAYS * DAY_MS);
    this.data.activity = keep.slice(-ACTIVITY_MAX);
  }

  activityRecent({ days = 90, now = Date.now() } = {}) {
    const since = now - days * DAY_MS;
    return this.activityList()
      .filter((e) => e.start >= since)
      .map((e) => ({ ...e, durationMs: e.end ? e.end - e.start : null }))
      .sort((a, b) => b.start - a.start);
  }

  clearActivity() {
    this.requireUnlocked();
    this.data.activity = [];
    this.save();
  }

  exportActivityCSV({ days = 365, now = Date.now() } = {}) {
    const iso = (ms) => (ms ? new Date(ms).toISOString().replace('T', ' ').slice(0, 19) : '');
    const lines = ['Tenant,Opened (UTC),Closed (UTC),Minutes'];
    for (const e of this.activityRecent({ days, now }).reverse()) {
      const mins = e.durationMs == null ? '' : (e.durationMs / 60000).toFixed(1);
      lines.push([escapeCell(e.name), iso(e.start), e.end ? iso(e.end) : e.unknownEnd ? 'Unknown' : 'Still open', mins].join(','));
    }
    return lines.join('\r\n') + '\r\n';
  }

  // ---------- export / import ----------

  activeForExport() {
    return this.data.tenants
      .filter((t) => !t.deletedAt)
      .map(({ name, domain, otherDomains, tenantId, email, password, tags, notes, startUrl, favourite, allowPasskeys, pinNotes, accounts }) => ({
        name,
        accounts: (accounts || []).map(({ label, email: e, password: p, method, allowPasskeys: ap, pwSince, pwExact }) => ({ label, email: e, password: p, method, allowPasskeys: ap, pwSince, pwExact })),
        domain,
        otherDomains: otherDomains || [],
        tenantId: tenantId || '',
        email,
        password,
        tags,
        notes,
        startUrl,
        favourite: !!favourite,
        allowPasskeys: !!allowPasskeys,
        pinNotes: !!pinNotes,
      }));
  }

  exportEncrypted(password) {
    this.requireUnlocked();
    if (!password || String(password).length < 8) throw new Error('EXPORT_PASSWORD_SHORT');
    const payload = Buffer.from(JSON.stringify({ tenants: this.activeForExport() }), 'utf8');
    return JSON.stringify({ format: EXPORT_FORMAT, v: 1, created: new Date().toISOString(), ...c.passwordEncrypt(payload, password) }, null, 2);
  }

  exportCSV() {
    this.requireUnlocked();
    const lines = [CSV_COLUMNS.join(',')];
    for (const t of this.activeForExport()) {
      lines.push(
        CSV_COLUMNS.map((col) => {
          const v = col === 'tags' || col === 'otherDomains' ? t[col].join('; ') : typeof t[col] === 'boolean' ? (t[col] ? 'yes' : '') : t[col];
          // Passwords are written exactly as stored so they survive a re-import.
          return escapeCell(v, { guardFormula: col !== 'password' });
        }).join(',')
      );
    }
    return lines.join('\r\n') + '\r\n';
  }

  static detectFormat(text) {
    const s = String(text).trim();
    if (s.startsWith('{')) {
      try {
        const j = JSON.parse(s);
        if (j.format === EXPORT_FORMAT) return 'encrypted';
        // Bitwarden's .json export: { encrypted, folders, items }. Its encrypted kind can't be read here.
        if (j && Array.isArray(j.items)) return 'bitwarden';
        if (j && j.encrypted === true) return 'bitwarden-encrypted';
      } catch {
        /* fall through */
      }
      return 'unknown';
    }
    return 'csv';
  }

  // Bitwarden's .json export (not encrypted): its logins become rows like a spreadsheet's.
  rowsFromBitwarden(text) {
    const j = JSON.parse(String(text));
    if (j.encrypted === true) throw new Error('BITWARDEN_ENCRYPTED');
    const folders = new Map((Array.isArray(j.folders) ? j.folders : []).map((f) => [f.id, f.name]));
    const collections = new Map((Array.isArray(j.collections) ? j.collections : []).map((f) => [f.id, f.name]));
    return (j.items || [])
      .filter((it) => it && it.type === 1 && it.login)
      .map((it) => {
        const uris = Array.isArray(it.login.uris) ? it.login.uris.map((u) => (u && u.uri) || '').filter(Boolean) : [];
        const tags = [folders.get(it.folderId), ...(Array.isArray(it.collectionIds) ? it.collectionIds.map((id) => collections.get(id)) : [])].filter(Boolean);
        const domain = uris.map(domainFromUri).find(Boolean) || '';
        return {
          name: cleanText(it.name, 120) || domain || cleanText(it.login.username, 320),
          domain,
          email: it.login.username || '',
          password: it.login.password || '',
          notes: it.notes || '',
          tags,
          favourite: !!it.favorite,
        };
      });
  }

  rowsFromCSV(text) {
    const rows = parseCSV(text);
    if (!rows.length) return [];
    const header = rows[0].map((h) => h.trim().toLowerCase().replace(/[^a-z]/g, ''));
    const alias = {
      name: ['name', 'tenant', 'tenantname', 'client', 'customer', 'company', 'title'],
      domain: ['domain', 'tenantdomain', 'url', 'website', 'maindomain'],
      otherDomains: ['otherdomains', 'extradomains', 'domains', 'moredomains'],
      email: ['email', 'username', 'login', 'user', 'adminemail', 'emailaddress', 'upn', 'loginusername'],
      password: ['password', 'pass', 'pwd', 'loginpassword'],
      uri: ['loginuri', 'uri'],
      type: ['type'],
      tags: ['tags', 'tag', 'group', 'category', 'folder', 'collections'],
      notes: ['notes', 'note', 'comments', 'comment', 'extra'],
      startUrl: ['starturl', 'startpage'],
      favourite: ['favourite', 'favorite', 'pinned', 'star'],
      tenantId: ['tenantid', 'directoryid'],
      allowPasskeys: ['allowpasskeys', 'passkeys', 'passkey'],
      pinNotes: ['pinnotes', 'keepnotesopen'],
    };
    const idx = {};
    for (const [field, names] of Object.entries(alias)) {
      idx[field] = header.findIndex((h) => names.includes(h));
    }
    if (idx.name < 0 && idx.email < 0) throw new Error('CSV_NO_HEADER');
    // A Bitwarden export (type, login_uri, login_username, login_password) also holds secure
    // notes, cards and identities: only logins are tenants. Other spreadsheets keep every row,
    // even with a column called "type".
    const bitwarden = header.includes('loginusername') || header.includes('loginpassword');
    const rowsIn = rows.slice(1).filter((r) => !bitwarden || idx.type < 0 || !r[idx.type] || /^login$/i.test(String(r[idx.type]).trim()));
    return rowsIn.map((r) => {
      const get = (f) => (idx[f] >= 0 ? r[idx[f]] ?? '' : '');
      const domain = unguard(get('domain')) || domainFromUri(unguard(get('uri')));
      return {
        name: unguard(get('name')) || domain || unguard(get('email')),
        domain,
        otherDomains: unguard(get('otherDomains')),
        email: unguard(get('email')),
        password: get('password'),
        tags: unguard(get('tags')),
        notes: unguard(get('notes')),
        startUrl: get('startUrl'),
        favourite: get('favourite'),
        tenantId: get('tenantId'),
        allowPasskeys: get('allowPasskeys'),
        pinNotes: get('pinNotes'),
      };
    });
  }

  import(text, { password } = {}) {
    this.requireUnlocked();
    const format = Vault.detectFormat(text);
    let rows;
    if (format === 'encrypted') {
      if (!password) throw new Error('PASSWORD_REQUIRED');
      const blob = JSON.parse(text);
      rows = JSON.parse(c.passwordDecrypt(blob, password).toString('utf8')).tenants || [];
    } else if (format === 'csv') {
      rows = this.rowsFromCSV(text);
    } else if (format === 'bitwarden' || format === 'bitwarden-encrypted') {
      rows = this.rowsFromBitwarden(text);
    } else {
      throw new Error('UNKNOWN_FORMAT');
    }

    const key = (t) => `${String(t.name).trim().toLowerCase()}|${String(t.email).trim().toLowerCase()}`;
    const existing = new Set(this.data.tenants.filter((t) => !t.deletedAt).map(key));
    // Tenants saved with a name but no login (e.g. an earlier import that missed the logins):
    // importing a login with the same name fills it in instead of adding a second tenant.
    const noLogin = new Map();
    for (const t of this.data.tenants) {
      if (!t.deletedAt && !(t.accounts || []).length && !t.email && !t.password) noLogin.set(String(t.name).trim().toLowerCase(), t);
    }
    let added = 0;
    let skipped = 0;
    let updated = 0;
    const now = Date.now();
    for (const row of rows) {
      let clean;
      try {
        clean = this.sanitise(row, {}, { imported: true, now });
      } catch {
        skipped++;
        continue;
      }
      if (existing.has(key(clean))) {
        skipped++;
        continue;
      }
      const bare = clean.accounts.length && noLogin.get(clean.name.trim().toLowerCase());
      if (bare) {
        noLogin.delete(clean.name.trim().toLowerCase());
        existing.delete(key(bare));
        Object.assign(bare, {
          accounts: clean.accounts,
          email: clean.email,
          password: clean.password,
          allowPasskeys: clean.allowPasskeys,
          // Only fill what is empty; anything you typed in TenantHop stays.
          domain: bare.domain || clean.domain,
          otherDomains: bare.otherDomains && bare.otherDomains.length ? bare.otherDomains : clean.otherDomains,
          notes: bare.notes || clean.notes,
          tags: bare.tags && bare.tags.length ? bare.tags : clean.tags,
          tenantId: bare.tenantId || clean.tenantId,
          updatedAt: now,
        });
        existing.add(key(bare));
        updated++;
        continue;
      }
      existing.add(key(clean));
      this.data.tenants.push({ id: c.newId(), ...clean, createdAt: now, updatedAt: now, lastUsedAt: null, deletedAt: null });
      added++;
    }
    if (added || updated) this.save();
    return { added, skipped, updated };
  }

  // ---------- full export / import ----------

  // Everything in the vault: tenants (including the bin), their accounts and accepted checks,
  // and Activity. Used by the full export.
  fullData() {
    this.requireUnlocked();
    return JSON.parse(JSON.stringify(this.data));
  }

  /**
   * Adds a full export's vault to this one without overwriting anything.
   * A tenant already here (same Microsoft tenant ID, or same name and main email) is kept as it
   * is; only its accepted checks are filled in where it has none for that check. Others are added.
   * Returns { idMap: { theirId: ourId }, added, matched, activity }.
   */
  mergeFull(theirs, now = Date.now(), parts = {}) {
    const want = { tenants: true, accepted: true, activity: true, ...parts };
    this.requireUnlocked();
    const lower = (x) => String(x || '').trim().toLowerCase();
    const key = (t) => `${lower(t.name)}|${lower(t.email)}`;
    const ours = this.data.tenants;
    const idMap = {};
    let added = 0;
    let matched = 0;
    for (const t of (theirs && Array.isArray(theirs.tenants) ? theirs.tenants : [])) {
      const live = !t.deletedAt;
      const same = ours.find((o) => !o.deletedAt === live && ((o.tenantId && t.tenantId && lower(o.tenantId) === lower(t.tenantId)) || key(o) === key(t)));
      if (same) {
        idMap[t.id] = same.id;
        if (!want.accepted) {
          matched++;
          continue;
        }
        const acc = { ...(same.accepted || {}) };
        let filled = false;
        for (const [k, v] of Object.entries(t.accepted || {})) {
          if (!acc[k]) {
            acc[k] = v;
            filled = true;
          }
        }
        if (filled) same.accepted = cleanAccepted(acc);
        matched++;
        continue;
      }
      if (!want.tenants || t.onlyAccepted) continue; // only there to carry accepted checks
      let clean;
      try {
        clean = this.sanitise(want.accepted ? t : { ...t, accepted: {} }, {}, { imported: true, now });
      } catch {
        continue;
      }
      // Keep each account's own ID, so everything is exactly as it was.
      const theirAccounts = Array.isArray(t.accounts) ? t.accounts : [];
      clean.accounts.forEach((acc, i) => {
        const was = theirAccounts[i] && theirAccounts[i].id;
        if (was && typeof was === 'string' && !clean.accounts.some((x, j) => j !== i && x.id === was)) acc.id = was;
      });
      const id = t.id && !ours.some((o) => o.id === t.id) ? t.id : c.newId();
      idMap[t.id] = id;
      ours.push({
        id,
        ...clean,
        createdAt: Number(t.createdAt) || now,
        updatedAt: now,
        lastUsedAt: Number(t.lastUsedAt) || null,
        deletedAt: t.deletedAt ? Number(t.deletedAt) || now : null,
      });
      added++;
    }
    let activity = 0;
    const list = this.activityList();
    const have = new Set(list.map((e) => e.id));
    for (const e of want.activity && theirs && Array.isArray(theirs.activity) ? theirs.activity : []) {
      if (!e || !e.id || have.has(e.id) || !Number.isFinite(e.start)) continue;
      list.push({ ...e, tenantId: idMap[e.tenantId] || e.tenantId });
      have.add(e.id);
      activity++;
    }
    list.sort((a, b) => a.start - b.start);
    this.pruneActivity(now);
    this.save();
    return { idMap, added, matched, activity };
  }

  // ---------- backups ----------

  // Both files exactly as they are on disk (already encrypted).
  snapshot() {
    return {
      keyfile: fs.readFileSync(this.keyFile, 'utf8'),
      vault: fs.readFileSync(this.vaultFile, 'utf8'),
    };
  }

  /**
   * Opens a backup's vault without changing this one: with this vault's key (a backup of the
   * same vault), or else through Windows like this vault does. Returns { data, key } or throws.
   */
  openSnapshot(snap) {
    if (!snap || typeof snap.keyfile !== 'string' || typeof snap.vault !== 'string') throw new Error('CORRUPT_DATA');
    const blob = JSON.parse(snap.vault);
    if (this.key) {
      try {
        return { data: c.decryptJSON(blob, this.key), key: Buffer.from(this.key) };
      } catch {
        /* another key */
      }
    }
    const kf = JSON.parse(snap.keyfile);
    if (kf.mode !== 'os') throw new Error('BACKUP_NEEDS_PASSWORD');
    let key;
    try {
      key = this.os.unprotect(kf.os);
      return { data: c.decryptJSON(blob, key), key };
    } catch {
      throw new Error('BACKUP_OTHER_COMPUTER');
    }
  }

  writeSnapshot(snap) {
    if (!snap || typeof snap.keyfile !== 'string' || typeof snap.vault !== 'string') throw new Error('CORRUPT_DATA');
    JSON.parse(snap.keyfile);
    JSON.parse(snap.vault);
    this.lock();
    fs.mkdirSync(this.dir, { recursive: true });
    writeFileAtomic(this.keyFile, snap.keyfile);
    writeFileAtomic(this.vaultFile, snap.vault);
  }
}

module.exports = { Vault, DEFAULT_START_URL, BIN_DAYS };
