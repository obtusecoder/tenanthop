'use strict';
// Saved tenant reports. Each report is up to three files in the reports folder, all
// encrypted with the same key as your saved logins:
//   <id>.meta    - tenant, date and a short summary (for the reports list)
//   <id>.report  - the report page itself (compressed)
//   <id>.snap    - a small summary for "changes since last time" and search
//   <id>.data    - what Microsoft answered, to build the report again with newer logic

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const c = require('../crypto');
const { findIn } = require('./changes');

const ID = /^[0-9a-f-]{36}$/;

function writeAtomic(file, text) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

class ReportStore {
  /** @param {string} dir  @param {() => Buffer} getKey  throws LOCKED when the vault is locked */
  constructor(dir, getKey) {
    this.dir = dir;
    this.getKey = getKey;
  }

  file(id, ext) {
    if (!ID.test(String(id))) throw new Error('NOT_FOUND');
    return path.join(this.dir, `${id}.${ext}`);
  }

  save({ id = null, tenantId, tenantName, html, summary = {}, createdAt = Date.now(), adminUpn = '', snapshot = null, data = null, builtWith = '', rebuilt = 0 }) {
    const key = this.getKey();
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    id = id && ID.test(id) ? id : c.newId();
    const meta = { id, tenantId, tenantName, createdAt, adminUpn, summary, bytes: Buffer.byteLength(html), builtWith, hasData: !!data || (rebuilt && this.hasData(id)), ...(rebuilt ? { rebuilt } : {}) };
    if (data) writeAtomic(this.file(id, 'data'), JSON.stringify(c.encryptBuffer(zlib.gzipSync(Buffer.from(JSON.stringify(data), 'utf8')), key)));
    writeAtomic(this.file(id, 'report'), JSON.stringify(c.encryptBuffer(zlib.gzipSync(Buffer.from(html, 'utf8')), key)));
    if (snapshot) writeAtomic(this.file(id, 'snap'), JSON.stringify(c.encryptBuffer(zlib.gzipSync(Buffer.from(JSON.stringify(snapshot), 'utf8')), key)));
    writeAtomic(this.file(id, 'meta'), JSON.stringify(c.encryptJSON(meta, key)));
    return meta;
  }

  // Every report's details, newest first. Decrypting hundreds of small files is slow, so the
  // details are kept in one encrypted index (and in memory), and a .meta file is only read
  // again when it changed.
  list() {
    const key = this.getKey();
    let names = [];
    try {
      names = fs.readdirSync(this.dir);
    } catch {
      return [];
    }
    if (!this.index || this.indexKey !== key) {
      this.indexKey = key;
      this.index = {};
      try {
        this.index = c.decryptJSON(JSON.parse(fs.readFileSync(path.join(this.dir, 'index.json'), 'utf8')), key) || {};
      } catch {
        /* none yet, or made with another key: built again below */
      }
    }
    const out = [];
    const seen = new Set();
    let changed = false;
    for (const n of names) {
      const m = /^([0-9a-f-]{36})\.meta$/.exec(n);
      if (!m) continue;
      seen.add(n);
      let mtime = 0;
      try {
        mtime = fs.statSync(path.join(this.dir, n)).mtimeMs;
      } catch {
        /* ignore */
      }
      const hit = this.index[n];
      if (hit && hit.mtime === mtime) {
        out.push(hit.meta);
        continue;
      }
      try {
        const meta = c.decryptJSON(JSON.parse(fs.readFileSync(path.join(this.dir, n), 'utf8')), key);
        this.index[n] = { mtime, meta };
        changed = true;
        out.push(meta);
      } catch {
        // Made with a different key (e.g. before restoring an older backup): can't be opened.
        out.push({ id: m[1], unreadable: true, createdAt: mtime, tenantName: 'Unknown tenant', summary: {} });
      }
    }
    for (const n of Object.keys(this.index)) {
      if (!seen.has(n)) {
        delete this.index[n];
        changed = true;
      }
    }
    if (changed) {
      try {
        writeAtomic(path.join(this.dir, 'index.json'), JSON.stringify(c.encryptJSON(this.index, key)));
      } catch {
        /* only a speed-up */
      }
    }
    return out.sort((a, b) => b.createdAt - a.createdAt);
  }

  read(id) {
    const key = this.getKey();
    let blob;
    try {
      blob = JSON.parse(fs.readFileSync(this.file(id, 'report'), 'utf8'));
    } catch (e) {
      if (e.message === 'NOT_FOUND') throw e;
      throw new Error('REPORT_MISSING');
    }
    return zlib.gunzipSync(c.decryptBuffer(blob, key)).toString('utf8');
  }

  hasData(id) {
    try {
      return fs.existsSync(this.file(id, 'data'));
    } catch {
      return false;
    }
  }

  // What Microsoft answered for a report, or null (reports before 2.2.0 don't have it).
  data(id) {
    const key = this.getKey();
    try {
      const blob = JSON.parse(fs.readFileSync(this.file(id, 'data'), 'utf8'));
      return JSON.parse(zlib.gunzipSync(c.decryptBuffer(blob, key)).toString('utf8'));
    } catch {
      return null;
    }
  }

  // The newest report for a tenant made before a time, that has a summary.
  snapshotBefore(tenantId, before) {
    for (const m of this.list()) {
      if (m.unreadable || m.tenantId !== tenantId || m.createdAt >= before) continue;
      const snap = this.snapshot(m.id);
      if (snap) return { meta: m, snap };
    }
    return null;
  }

  // The saved summary of one report, or null (older reports don't have one).
  snapshot(id) {
    const key = this.getKey();
    try {
      const blob = JSON.parse(fs.readFileSync(this.file(id, 'snap'), 'utf8'));
      return JSON.parse(zlib.gunzipSync(c.decryptBuffer(blob, key)).toString('utf8'));
    } catch {
      return null;
    }
  }

  // The newest report for a tenant that has a summary, to compare a new report with.
  latestSnapshot(tenantId) {
    for (const m of this.list()) {
      if (m.unreadable || m.tenantId !== tenantId) continue;
      const snap = this.snapshot(m.id);
      if (snap) return { meta: m, snap };
    }
    return null;
  }

  // People and mailboxes matching a search, in each tenant's newest report.
  search(query) {
    const seen = new Set();
    const out = [];
    for (const m of this.list()) {
      if (m.unreadable || seen.has(m.tenantId)) continue;
      const snap = this.snapshot(m.id);
      if (!snap) continue;
      seen.add(m.tenantId);
      for (const hit of findIn(snap, query)) out.push({ ...hit, reportId: m.id, tenantId: m.tenantId, tenantName: m.tenantName, createdAt: m.createdAt });
      if (out.length >= 100) break;
    }
    return out;
  }

  // Keeps only the newest `keep` reports of each tenant (0 = keep all). Returns how many were removed.
  prune(keep, tenantId = null) {
    if (!keep) return 0;
    const counts = new Map();
    let removed = 0;
    for (const m of this.list()) {
      if (m.unreadable || (tenantId && m.tenantId !== tenantId)) continue;
      const n = (counts.get(m.tenantId) || 0) + 1;
      counts.set(m.tenantId, n);
      if (n > keep) {
        this.remove(m.id);
        removed++;
      }
    }
    return removed;
  }

  // A report's files as they'd be without this computer's encryption (still gzipped), for the full export.
  rawParts(id) {
    const key = this.getKey();
    const part = (ext) => {
      try {
        return c.decryptBuffer(JSON.parse(fs.readFileSync(this.file(id, ext), 'utf8')), key);
      } catch {
        return null;
      }
    };
    const meta = (() => {
      try {
        return c.decryptJSON(JSON.parse(fs.readFileSync(this.file(id, 'meta'), 'utf8')), key);
      } catch {
        return null;
      }
    })();
    const report = part('report');
    if (!meta || !report) return null;
    return { meta, report, snap: part('snap'), data: part('data') };
  }

  // Saves a report from a full export, encrypted for this computer. Skipped if it's already here.
  saveRaw({ meta, report, snap = null, data = null }) {
    if (!meta || !ID.test(String(meta.id)) || !Buffer.isBuffer(report)) return false;
    if (fs.existsSync(this.file(meta.id, 'meta'))) return false;
    zlib.gunzipSync(report); // must be a real report
    const key = this.getKey();
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    if (data) writeAtomic(this.file(meta.id, 'data'), JSON.stringify(c.encryptBuffer(data, key)));
    if (snap) writeAtomic(this.file(meta.id, 'snap'), JSON.stringify(c.encryptBuffer(snap, key)));
    writeAtomic(this.file(meta.id, 'report'), JSON.stringify(c.encryptBuffer(report, key)));
    writeAtomic(this.file(meta.id, 'meta'), JSON.stringify(c.encryptJSON({ ...meta, hasData: !!data }, key)));
    return true;
  }

  remove(id) {
    for (const ext of ['report', 'meta', 'snap', 'data']) {
      try {
        fs.unlinkSync(this.file(id, ext));
      } catch (e) {
        if (e.message === 'NOT_FOUND') throw e;
      }
    }
  }
}

module.exports = { ReportStore };
