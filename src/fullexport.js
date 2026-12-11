'use strict';
// Full export: everything in TenantHop in one password-protected file, to move to another
// computer or reinstall and carry on where you were. Tenants (with the bin), their accounts and
// passwords, accepted checks, Activity, every saved report, settings and the window's own choices.
//
// The file is text, one line per part, so a large one never has to be in memory at once:
//   line 1   { format, v, created, app, kdf, salt, N, r, p, check }   (not secret)
//   then     one encrypted part per line: { t: 'vault' | 'settings' | 'report' | 'end', ... }
// Each part is gzipped, then encrypted with AES-256-GCM using a key made from the password
// with scrypt. The line order is checked, so parts can't be dropped or swapped unnoticed.

const fs = require('fs');
const zlib = require('zlib');
const crypto = require('crypto');
const readline = require('readline');
const c = require('./crypto');

const FORMAT = 'tenanthop-full';
const SCRYPT = { N: 2 ** 16, r: 8, p: 1 };
const CHECK = 'TenantHop full export';

// Settings that travel, folders included (a folder is only used again if it exists on the
// new computer). The window's size and position stay behind, as the screen may be different.
const SETTINGS = ['licencePrices', 'licencePeriods', 'licenceLeaveOut', 'currency', 'brand', 'reportKeep', 'weekly', 'notifications', 'pageCache', 'passwordDays', 'idleCloseHours', 'autoLockMinutes', 'theme', 'checkUpdates', 'backupDir', 'todo'];

function settingsForExport(settings) {
  const out = {};
  for (const k of SETTINGS) if (settings[k] !== undefined) out[k] = JSON.parse(JSON.stringify(settings[k]));
  return out;
}

/**
 * Fills in settings from a full export without changing anything already set here.
 * Lists of prices and the like are merged: a licence priced here keeps its price.
 * Returns the names of the settings that changed.
 */
function mergeSettings(ours, theirs, { folderExists = () => false, defaults = {} } = {}) {
  const changed = [];
  // A setting still at TenantHop's default (as on a new install) hasn't been chosen here.
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const unset = (k) => {
    const v = ours[k];
    if (v === undefined || v === null) return true;
    if (k === 'weekly' && defaults.weekly) return same({ day: v.day, mode: v.mode }, { day: defaults.weekly.day, mode: defaults.weekly.mode });
    return defaults[k] !== undefined && same(v, defaults[k]);
  };
  for (const k of SETTINGS) {
    let v = theirs && theirs[k];
    if (v === undefined) continue;
    if (k === 'backupDir' && !(v && folderExists(v))) continue;
    if (k === 'weekly' && v && v.folder && !folderExists(v.folder)) v = { ...v, folder: '' };
    if (k === 'weekly' && !unset('weekly') && ours.weekly && !ours.weekly.folder && v.folder && ours.weekly.day === v.day) {
      ours.weekly = { ...ours.weekly, folder: v.folder };
      changed.push(k);
      continue;
    }
    const isMap = v && typeof v === 'object' && !Array.isArray(v) && ['licencePrices', 'licencePeriods', 'licenceLeaveOut', 'brand', 'todo'].includes(k);
    if (isMap) {
      const merged = { ...v, ...(ours[k] || {}) };
      if (JSON.stringify(merged) !== JSON.stringify(ours[k] || {})) {
        ours[k] = merged;
        changed.push(k);
      }
    } else if (unset(k) && !same(ours[k], v)) {
      ours[k] = v;
      changed.push(k);
    }
  }
  return changed;
}

const seal = (obj, key, n) => {
  const part = { n, ...obj };
  return JSON.stringify(c.encryptBuffer(zlib.gzipSync(Buffer.from(JSON.stringify(part), 'utf8')), key));
};
const unseal = (line, key) => {
  let buf;
  try {
    buf = c.decryptBuffer(JSON.parse(line), key);
  } catch {
    throw new Error('FULL_EXPORT_DAMAGED');
  }
  return JSON.parse(zlib.gunzipSync(buf).toString('utf8'));
};
const b64 = (buf) => (buf ? buf.toString('base64') : null);

/**
 * Writes a full export.
 * @param {string} file
 * @param {{ password, appVersion, vault: object, settings: object, prefs: object, reports: Iterable<{meta, report, snap, data}> }} what
 *   prefs: the window's own small choices (its storage keys starting tenanthop.)
 *   reports: each report's gzipped parts (see ReportStore.rawParts)
 */
async function writeFull(file, { password, appVersion = '', vault, settings, prefs = {}, reports }) {
  if (!password || String(password).length < 8) throw new Error('EXPORT_PASSWORD_SHORT');
  const salt = crypto.randomBytes(16).toString('base64');
  const key = c.deriveKey(password, salt, SCRYPT);
  const tmp = `${file}.part`;
  const out = fs.createWriteStream(tmp, { mode: 0o600 });
  const write = (s) => (out.write(`${s}\n`) ? Promise.resolve() : new Promise((r) => out.once('drain', r)));
  let n = 0;
  let count = 0;
  try {
    await write(JSON.stringify({ format: FORMAT, v: 1, created: new Date().toISOString(), app: appVersion, kdf: 'scrypt', salt, ...SCRYPT, check: c.encryptBuffer(Buffer.from(CHECK), key) }));
    await write(seal({ t: 'vault', data: vault }, key, n++));
    await write(seal({ t: 'settings', data: settingsForExport(settings || {}) }, key, n++));
    await write(seal({ t: 'prefs', data: prefs || {} }, key, n++));
    for (const r of reports) {
      if (!r) continue;
      await write(seal({ t: 'report', meta: r.meta, report: b64(r.report), snap: b64(r.snap), data: b64(r.data) }, key, n++));
      count++;
    }
    await write(seal({ t: 'end', reports: count }, key, n++));
    await new Promise((res, rej) => out.end((e) => (e ? rej(e) : res())));
    fs.renameSync(tmp, file);
  } catch (e) {
    out.destroy();
    try {
      fs.unlinkSync(tmp);
    } catch {
      /* nothing written */
    }
    throw e;
  }
  return { reports: count, bytes: fs.statSync(file).size };
}

// Whether a file is a full export, from its first line.
function isFullExport(file) {
  try {
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(512);
    const n = fs.readSync(fd, buf, 0, 512, 0);
    fs.closeSync(fd);
    return buf.subarray(0, n).toString('utf8').includes(`"format":"${FORMAT}"`);
  } catch {
    return false;
  }
}

/**
 * Reads a full export, calling onPart for each part in order: ({ t: 'vault', data }),
 * ({ t: 'settings', data }), ({ t: 'report', meta, report, snap, data } with Buffers).
 * Throws WRONG_PASSWORD, FULL_EXPORT_DAMAGED or FULL_EXPORT_INCOMPLETE.
 */
async function readFull(file, password, onPart) {
  const rl = readline.createInterface({ input: fs.createReadStream(file, 'utf8'), crlfDelay: Infinity });
  let key = null;
  let n = 0;
  let ended = false;
  try {
    for await (const line of rl) {
      if (!line.trim()) continue;
      if (!key) {
        let head;
        try {
          head = JSON.parse(line);
        } catch {
          throw new Error('UNKNOWN_FORMAT');
        }
        if (head.format !== FORMAT) throw new Error('UNKNOWN_FORMAT');
        if (head.v !== 1) throw new Error('FULL_EXPORT_NEWER');
        key = c.deriveKey(password || '', head.salt, { N: head.N, r: head.r, p: head.p });
        try {
          if (c.decryptBuffer(head.check, key).toString() !== CHECK) throw new Error();
        } catch {
          throw new Error('WRONG_PASSWORD');
        }
        continue;
      }
      if (ended) throw new Error('FULL_EXPORT_DAMAGED');
      const part = unseal(line, key);
      if (part.n !== n++) throw new Error('FULL_EXPORT_DAMAGED');
      if (part.t === 'end') {
        ended = true;
        continue;
      }
      if (part.t === 'report') {
        const buf = (x) => (x ? Buffer.from(x, 'base64') : null);
        await onPart({ t: 'report', meta: part.meta, report: buf(part.report), snap: buf(part.snap), data: buf(part.data) });
      } else await onPart({ t: part.t, data: part.data });
    }
  } finally {
    rl.close();
  }
  if (!key) throw new Error('UNKNOWN_FORMAT');
  if (!ended) throw new Error('FULL_EXPORT_INCOMPLETE');
}

module.exports = { writeFull, readFull, isFullExport, mergeSettings, settingsForExport, SETTINGS };
