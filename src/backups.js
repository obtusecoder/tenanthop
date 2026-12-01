'use strict';
// Automatic backups: one after first setup, then one a week, keeping the 6 newest.
// Each backup holds the vault exactly as it is on disk, so it stays encrypted.

const fs = require('fs');
const path = require('path');

const PREFIX = 'TenantHop-backup-';
const EXT = '.thbak';
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

function stamp(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

class Backups {
  constructor({ dir, keep = 6, everyMs = WEEK_MS }) {
    this.dir = dir;
    this.keep = keep;
    this.everyMs = everyMs;
  }

  setDir(dir) {
    this.dir = dir;
  }

  list() {
    if (!fs.existsSync(this.dir)) return [];
    return fs
      .readdirSync(this.dir)
      .filter((f) => f.startsWith(PREFIX) && f.endsWith(EXT))
      .map((f) => {
        const full = path.join(this.dir, f);
        let created = 0;
        let reason = '';
        try {
          const meta = JSON.parse(fs.readFileSync(full, 'utf8'));
          created = Date.parse(meta.created) || 0;
          reason = meta.reason || '';
        } catch {
          created = fs.statSync(full).mtimeMs;
        }
        return { file: f, path: full, created, reason };
      })
      .sort((a, b) => b.created - a.created);
  }

  latest() {
    return this.list()[0] || null;
  }

  isDue(now = Date.now()) {
    const last = this.latest();
    return !last || now - last.created >= this.everyMs;
  }

  create(snapshot, reason = 'weekly', now = new Date()) {
    fs.mkdirSync(this.dir, { recursive: true });
    let name = `${PREFIX}${stamp(now)}${EXT}`;
    let n = 1;
    while (fs.existsSync(path.join(this.dir, name))) name = `${PREFIX}${stamp(now)}-${n++}${EXT}`;
    const body = { format: 'tenanthop-backup', v: 1, created: now.toISOString(), reason, snapshot };
    const full = path.join(this.dir, name);
    fs.writeFileSync(full + '.tmp', JSON.stringify(body), { mode: 0o600 });
    fs.renameSync(full + '.tmp', full);
    this.prune();
    return full;
  }

  prune() {
    for (const old of this.list().slice(this.keep)) {
      try {
        fs.unlinkSync(old.path);
      } catch {
        /* ignore files we cannot remove */
      }
    }
  }

  read(file) {
    // Only allow files from the backup folder.
    const full = path.join(this.dir, path.basename(file));
    const body = JSON.parse(fs.readFileSync(full, 'utf8'));
    if (body.format !== 'tenanthop-backup' || !body.snapshot) throw new Error('CORRUPT_DATA');
    return body.snapshot;
  }
}

module.exports = { Backups, WEEK_MS };
