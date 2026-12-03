'use strict';
// Saved tenant reports. Each report is two files in the reports folder, both
// encrypted with the same key as your saved logins:
//   <id>.meta    - tenant, date and a short summary (for the reports list)
//   <id>.report  - the report page itself (compressed)

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const c = require('../crypto');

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

  save({ tenantId, tenantName, html, summary = {}, createdAt = Date.now(), adminUpn = '' }) {
    const key = this.getKey();
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const id = c.newId();
    const meta = { id, tenantId, tenantName, createdAt, adminUpn, summary, bytes: Buffer.byteLength(html) };
    writeAtomic(this.file(id, 'report'), JSON.stringify(c.encryptBuffer(zlib.gzipSync(Buffer.from(html, 'utf8')), key)));
    writeAtomic(this.file(id, 'meta'), JSON.stringify(c.encryptJSON(meta, key)));
    return meta;
  }

  list() {
    const key = this.getKey();
    let names = [];
    try {
      names = fs.readdirSync(this.dir);
    } catch {
      return [];
    }
    const out = [];
    for (const n of names) {
      const m = /^([0-9a-f-]{36})\.meta$/.exec(n);
      if (!m) continue;
      try {
        out.push(c.decryptJSON(JSON.parse(fs.readFileSync(path.join(this.dir, n), 'utf8')), key));
      } catch {
        // Made with a different key (e.g. before restoring an older backup): can't be opened.
        let at = 0;
        try {
          at = fs.statSync(path.join(this.dir, n)).mtimeMs;
        } catch {
          /* ignore */
        }
        out.push({ id: m[1], unreadable: true, createdAt: at, tenantName: 'Unknown tenant', summary: {} });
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

  remove(id) {
    for (const ext of ['report', 'meta']) {
      try {
        fs.unlinkSync(this.file(id, ext));
      } catch (e) {
        if (e.message === 'NOT_FOUND') throw e;
      }
    }
  }
}

module.exports = { ReportStore };
