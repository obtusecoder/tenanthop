'use strict';
// Automatic backups: one after first setup, then one a week, keeping the 6 newest.
// Each backup holds the vault exactly as it is on disk, so it stays encrypted, and the settings
// (encrypted with the vault's key). Saved reports are copied into a "reports" folder beside
// them, already encrypted; a report deleted in TenantHop stays there, so it can be brought back.
// Everything can also be copied to a second folder (OneDrive, a network share).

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

  get reportsDir() {
    return path.join(this.dir, 'reports');
  }

  create(snapshot, reason = 'weekly', now = new Date(), extra = {}) {
    fs.mkdirSync(this.dir, { recursive: true });
    let name = `${PREFIX}${stamp(now)}${EXT}`;
    let n = 1;
    while (fs.existsSync(path.join(this.dir, name))) name = `${PREFIX}${stamp(now)}-${n++}${EXT}`;
    const body = { format: 'tenanthop-backup', v: 1, created: now.toISOString(), reason, snapshot, ...(extra.settings ? { settings: extra.settings } : {}) };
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
    return this.readBody(file).snapshot;
  }

  // The whole backup: { snapshot, settings (encrypted, from 2.5.0), created, reason }.
  readBody(file) {
    // Only allow files from the backup folder.
    const full = path.join(this.dir, path.basename(file));
    const body = JSON.parse(fs.readFileSync(full, 'utf8'));
    if (body.format !== 'tenanthop-backup' || !body.snapshot) throw new Error('CORRUPT_DATA');
    return body;
  }

  /**
   * Copies saved reports into the backup's reports folder: new ones, and ones that changed
   * (brought up to date by a newer version). Never removes one, so deleted reports stay.
   * Returns how many files were copied.
   */
  syncReports(fromDir) {
    return copyNew(fromDir, this.reportsDir, (f) => /^[a-z0-9-]+\.(meta|report|snap|data)$/i.test(f));
  }

  // Report IDs kept in the backup.
  reportIds() {
    try {
      return fs
        .readdirSync(this.reportsDir)
        .filter((f) => f.endsWith('.meta'))
        .map((f) => f.slice(0, -5));
    } catch {
      return [];
    }
  }

  /** Copies everything here to a second folder: the newest backups and the reports. */
  mirror(toDir) {
    fs.mkdirSync(toDir, { recursive: true });
    copyNew(this.dir, toDir, (f) => f.startsWith(PREFIX) && f.endsWith(EXT));
    copyNew(this.reportsDir, path.join(toDir, 'reports'), (f) => /^[a-z0-9-]+\.(meta|report|snap|data)$/i.test(f));
    new Backups({ dir: toDir, keep: this.keep }).prune();
  }
}

// Copies files that are new or a different size or age; returns how many were copied.
function copyNew(from, to, want) {
  let names = [];
  try {
    names = fs.readdirSync(from).filter(want);
  } catch {
    return 0;
  }
  fs.mkdirSync(to, { recursive: true });
  let n = 0;
  for (const f of names) {
    const a = path.join(from, f);
    const b = path.join(to, f);
    try {
      const sa = fs.statSync(a);
      let same = false;
      try {
        const sb = fs.statSync(b);
        same = sb.size === sa.size && sb.mtimeMs >= sa.mtimeMs;
      } catch {
        /* not there yet */
      }
      if (same) continue;
      fs.copyFileSync(a, `${b}.tmp`);
      fs.renameSync(`${b}.tmp`, b);
      n++;
    } catch {
      /* skip a file that can't be copied; the next backup tries again */
    }
  }
  return n;
}

module.exports = { Backups, WEEK_MS };
