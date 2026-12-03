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

function publicView(t) {
  // What the list screen gets: everything except the password itself.
  const { password, ...rest } = t;
  return { ...rest, hasPassword: !!password };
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

  sanitise(input, existing = {}) {
    const name = cleanText(input.name ?? existing.name, 120);
    if (!name) throw new Error('NAME_REQUIRED');
    const domain = cleanText(input.domain ?? existing.domain, 255).toLowerCase();
    return {
      name,
      domain, // the main domain
      otherDomains: cleanDomainList(input.otherDomains !== undefined ? input.otherDomains : existing.otherDomains || [], domain),
      email: cleanText(input.email ?? existing.email, 320),
      password: input.password !== undefined ? String(input.password) : existing.password || '',
      tags: cleanTags(input.tags ?? existing.tags),
      notes: String(input.notes ?? existing.notes ?? '').slice(0, 20000),
      startUrl: input.startUrl !== undefined ? cleanUrl(input.startUrl) : existing.startUrl || '',
      tenantId: input.tenantId !== undefined ? cleanGuid(input.tenantId) : existing.tenantId || '',
      favourite: input.favourite !== undefined ? yes(input.favourite) : !!existing.favourite,
      allowPasskeys: input.allowPasskeys !== undefined ? yes(input.allowPasskeys) : !!existing.allowPasskeys,
      pinNotes: input.pinNotes !== undefined ? yes(input.pinNotes) : !!existing.pinNotes,
    };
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
    return { ...this.find(id) };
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
      .map(({ name, domain, otherDomains, tenantId, email, password, tags, notes, startUrl, favourite, allowPasskeys, pinNotes }) => ({
        name,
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
        if (JSON.parse(s).format === EXPORT_FORMAT) return 'encrypted';
      } catch {
        /* fall through */
      }
      return 'unknown';
    }
    return 'csv';
  }

  rowsFromCSV(text) {
    const rows = parseCSV(text);
    if (!rows.length) return [];
    const header = rows[0].map((h) => h.trim().toLowerCase().replace(/[^a-z]/g, ''));
    const alias = {
      name: ['name', 'tenant', 'tenantname', 'client', 'customer', 'company', 'title'],
      domain: ['domain', 'tenantdomain', 'url', 'website', 'maindomain'],
      otherDomains: ['otherdomains', 'extradomains', 'domains', 'moredomains'],
      email: ['email', 'username', 'login', 'user', 'adminemail', 'emailaddress', 'upn'],
      password: ['password', 'pass', 'pwd'],
      tags: ['tags', 'tag', 'group', 'category', 'folder'],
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
    return rows.slice(1).map((r) => {
      const get = (f) => (idx[f] >= 0 ? r[idx[f]] ?? '' : '');
      return {
        name: unguard(get('name')) || unguard(get('domain')) || unguard(get('email')),
        domain: unguard(get('domain')),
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
    } else {
      throw new Error('UNKNOWN_FORMAT');
    }

    const key = (t) => `${String(t.name).trim().toLowerCase()}|${String(t.email).trim().toLowerCase()}`;
    const existing = new Set(this.data.tenants.filter((t) => !t.deletedAt).map(key));
    let added = 0;
    let skipped = 0;
    const now = Date.now();
    for (const row of rows) {
      let clean;
      try {
        clean = this.sanitise(row);
      } catch {
        skipped++;
        continue;
      }
      if (existing.has(key(clean))) {
        skipped++;
        continue;
      }
      existing.add(key(clean));
      this.data.tenants.push({ id: c.newId(), ...clean, createdAt: now, updatedAt: now, lastUsedAt: null, deletedAt: null });
      added++;
    }
    if (added) this.save();
    return { added, skipped };
  }

  // ---------- backups ----------

  // Both files exactly as they are on disk (already encrypted).
  snapshot() {
    return {
      keyfile: fs.readFileSync(this.keyFile, 'utf8'),
      vault: fs.readFileSync(this.vaultFile, 'utf8'),
    };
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
