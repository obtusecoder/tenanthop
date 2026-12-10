'use strict';
// Shared page files: one encrypted copy of Microsoft's public page code (scripts, styles,
// fonts, images from its content servers) that every tenant's tab loads from.
//
// Each tab still has its own memory-only session, cookies and sign-in. Only requests to
// Microsoft's content servers are looked at, and a response is only kept when it's public
// and long-lived with nothing personal in it (no cookies set, not private). Everything else,
// sign-in and all tenant data included, goes to Microsoft untouched.
//
// Tabs are hooked in with Chromium's request interception (the DevTools protocol's Fetch
// domain), limited to those servers, so nothing else is slowed down or changed.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Microsoft's content servers for the admin centres and the sign-in page.
const HOSTS = [
  '*.cdn.office.net', // admin.microsoft.com, Exchange, Teams, Defender, Purview, Office
  '*.cdn.office365.com',
  '*.msauth.net', // sign-in page
  '*.msftauth.net',
  '*.portal.azure.net', // Entra, Intune, Azure portal
  '*.portal.azure.com', // only static files are kept; see cacheable()
  '*.static.microsoft',
  'static2.sharepointonline.com',
  '*.sharepointonline.com',
];

const MAX_FILE = 20 * 1024 * 1024; // larger files aren't worth keeping
const MIN_LIFE = 24 * 3600 * 1000; // only files Microsoft says stay the same for a day or more
const MAX_LIFE = 365 * 24 * 3600 * 1000;
const MEMORY_BYTES = 64 * 1024 * 1024; // recently used files kept in memory too
const MAGIC = Buffer.from('THPC1');

// Headers not passed back when a file is served from the cache.
const DROP = new Set(['content-encoding', 'content-length', 'transfer-encoding', 'connection', 'keep-alive', 'set-cookie', 'set-cookie2', 'age', 'date', 'alt-svc', 'report-to', 'nel']);

const lower = (h) => {
  const out = {};
  for (const x of Array.isArray(h) ? h : Object.entries(h || {}).map(([name, value]) => ({ name, value }))) out[String(x.name).toLowerCase()] = String(x.value);
  return out;
};

// URLs that look like they carry a signature or token are never kept.
const SECRET_QUERY = /[?&](sig|signature|token|access_token|code|sv|se|skoid|st|session|auth)=/i;

/**
 * Whether a response can be kept and shared between tenants, and until when.
 * Returns the expiry time (ms), or 0 when it must not be kept.
 */
function cacheable({ url, method = 'GET', status, requestHeaders = {}, responseHeaders = {}, size = 0, now = Date.now() }) {
  if (String(method).toUpperCase() !== 'GET' || status !== 200) return 0;
  if (!/^https:\/\//i.test(url) || SECRET_QUERY.test(url)) return 0;
  const req = lower(requestHeaders);
  if (req.authorization || req.cookie || req.range) return 0;
  const h = lower(responseHeaders);
  if (h['set-cookie'] || h['set-cookie2']) return 0;
  if (size > MAX_FILE) return 0;
  const type = (h['content-type'] || '').toLowerCase();
  if (/text\/html|application\/json/.test(type)) return 0; // pages and data, not page code
  const cc = (h['cache-control'] || '').toLowerCase();
  if (/no-store|private|no-cache/.test(cc)) return 0;
  const vary = (h.vary || '').toLowerCase().split(',').map((x) => x.trim()).filter(Boolean);
  if (vary.some((v) => v !== 'accept-encoding' && v !== 'origin')) return 0;
  let life = 0;
  const m = /(?:^|,)\s*(?:s-)?max-age=(\d+)/.exec(cc);
  if (m) life = Number(m[1]) * 1000;
  if (/immutable/.test(cc)) life = Math.max(life, MAX_LIFE);
  if (!m && h.expires) {
    const at = Date.parse(h.expires);
    if (at) life = at - now;
  }
  if (life < MIN_LIFE) return 0;
  return now + Math.min(life, MAX_LIFE);
}

// The same file can come back differently for different sites when it says "Vary: Origin".
function keyFor(url, requestHeaders, responseHeaders) {
  const h = lower(responseHeaders || {});
  const byOrigin = /(^|,)\s*origin\s*(,|$)/i.test(h.vary || '') && h['access-control-allow-origin'] && h['access-control-allow-origin'] !== '*';
  const origin = byOrigin ? lower(requestHeaders).origin || '' : '';
  return `${url}${origin ? `|${origin}` : ''}`;
}

class PageCache {
  /**
   * @param {{ dir: string, getKey: () => Buffer|null, maxBytes?: number }} opts
   *   getKey: the vault key (or null while locked: nothing is read or written then)
   */
  constructor({ dir, getKey, maxBytes = 4096 * 1024 * 1024 }) {
    this.dir = dir;
    this.getKey = getKey;
    this.maxBytes = maxBytes;
    this.memory = new Map(); // name -> { meta, body }
    this.memoryBytes = 0;
    this.total = null; // bytes on disk, worked out on first use
    this.hits = 0;
    this.misses = 0;
    this.byOrigin = new Set(); // URLs whose copies depend on the requesting site
  }

  key() {
    const k = this.getKey();
    return k ? crypto.createHmac('sha256', k).update('tenanthop page cache').digest() : null;
  }

  name(cacheKey) {
    return crypto.createHash('sha256').update(cacheKey).digest('hex');
  }

  file(name) {
    return path.join(this.dir, name.slice(0, 2), name);
  }

  remember(name, entry) {
    const n = entry.body.length;
    if (n > MEMORY_BYTES / 4) return;
    if (this.memory.has(name)) this.memoryBytes -= this.memory.get(name).body.length;
    this.memory.delete(name);
    this.memory.set(name, entry);
    this.memoryBytes += n;
    for (const [k, v] of this.memory) {
      if (this.memoryBytes <= MEMORY_BYTES) break;
      this.memory.delete(k);
      this.memoryBytes -= v.body.length;
    }
  }

  /** A kept file: { status, headers: [{name, value}], body: Buffer } or null. */
  get(url, requestHeaders = {}, now = Date.now()) {
    const key = this.key();
    if (!key) return null;
    const cacheKey = this.byOrigin.has(url) ? keyFor(url, requestHeaders, { vary: 'origin', 'access-control-allow-origin': 'x' }) : url;
    const name = this.name(cacheKey);
    let entry = this.memory.get(name);
    if (!entry) {
      let blob;
      try {
        blob = fs.readFileSync(this.file(name));
      } catch {
        this.misses++;
        return null;
      }
      try {
        entry = this.open(blob, key);
      } catch {
        this.drop(name); // damaged, or from an older key
        this.misses++;
        return null;
      }
      try {
        const t = new Date(now);
        fs.utimesSync(this.file(name), t, t); // most recently used, for clearing out old files
      } catch {
        /* only for tidying */
      }
    }
    if (entry.meta.url !== url || entry.meta.expires <= now) {
      this.drop(name);
      this.misses++;
      return null;
    }
    this.remember(name, entry);
    this.hits++;
    return { status: entry.meta.status, headers: entry.meta.headers, body: entry.body };
  }

  /** Keeps a response if it may be shared. Returns true when it was kept. */
  put({ url, method, status, requestHeaders, responseHeaders, body, now = Date.now() }) {
    const key = this.key();
    if (!key || !Buffer.isBuffer(body)) return false;
    const expires = cacheable({ url, method, status, requestHeaders, responseHeaders, size: body.length, now });
    if (!expires) return false;
    const cacheKey = keyFor(url, requestHeaders, responseHeaders);
    if (cacheKey !== url) this.byOrigin.add(url);
    const name = this.name(cacheKey);
    const headers = Object.entries(lower(responseHeaders))
      .filter(([k]) => !DROP.has(k))
      .map(([name, value]) => ({ name, value }));
    const meta = { url, status, headers, expires, storedAt: now };
    const blob = this.seal(meta, body, key);
    const file = this.file(name);
    this.sizeOnDisk(); // counted before this file is written, so it isn't counted twice
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      let before = 0;
      try {
        before = fs.statSync(file).size;
      } catch {
        /* new */
      }
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, blob, { mode: 0o600 });
      fs.renameSync(tmp, file);
      this.total += blob.length - before;
    } catch {
      return false;
    }
    this.remember(name, { meta, body });
    if (this.total > this.maxBytes) this.trim();
    return true;
  }

  seal(meta, body, key) {
    const m = Buffer.from(JSON.stringify(meta));
    const len = Buffer.alloc(4);
    len.writeUInt32BE(m.length);
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', key, iv);
    const data = Buffer.concat([c.update(Buffer.concat([len, m, body])), c.final()]);
    return Buffer.concat([MAGIC, iv, c.getAuthTag(), data]);
  }

  open(blob, key) {
    if (!blob.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('CORRUPT');
    let at = MAGIC.length;
    const iv = blob.subarray(at, (at += 12));
    const tag = blob.subarray(at, (at += 16));
    const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
    d.setAuthTag(tag);
    const plain = Buffer.concat([d.update(blob.subarray(at)), d.final()]);
    const n = plain.readUInt32BE(0);
    const meta = JSON.parse(plain.subarray(4, 4 + n).toString('utf8'));
    return { meta, body: plain.subarray(4 + n) };
  }

  drop(name) {
    const e = this.memory.get(name);
    if (e) {
      this.memory.delete(name);
      this.memoryBytes -= e.body.length;
    }
    try {
      const file = this.file(name);
      const n = fs.statSync(file).size;
      fs.unlinkSync(file);
      if (this.total != null) this.total -= n;
    } catch {
      /* already gone */
    }
  }

  // Every kept file with its size and when it was last used, oldest first.
  files() {
    const out = [];
    let dirs = [];
    try {
      dirs = fs.readdirSync(this.dir);
    } catch {
      return out;
    }
    for (const d of dirs) {
      let names = [];
      try {
        names = fs.readdirSync(path.join(this.dir, d));
      } catch {
        continue;
      }
      for (const n of names) {
        try {
          const st = fs.statSync(path.join(this.dir, d, n));
          if (st.isFile()) out.push({ name: n, size: st.size, used: st.mtimeMs, tmp: n.endsWith('.tmp') });
        } catch {
          /* removed meanwhile */
        }
      }
    }
    return out.sort((a, b) => a.used - b.used);
  }

  sizeOnDisk() {
    if (this.total == null) this.total = this.files().reduce((n, f) => n + f.size, 0);
    return this.total;
  }

  // Removes the least recently used files until it's under 90% of the limit.
  trim() {
    const list = this.files();
    let total = list.reduce((n, f) => n + f.size, 0);
    for (const f of list) {
      if (total <= this.maxBytes * 0.9 && !f.tmp) continue;
      try {
        fs.unlinkSync(path.join(this.dir, f.name.slice(0, 2), f.name));
        total -= f.size;
        const e = this.memory.get(f.name);
        if (e) {
          this.memory.delete(f.name);
          this.memoryBytes -= e.body.length;
        }
      } catch {
        /* in use or gone */
      }
    }
    this.total = total;
  }

  stats() {
    const list = this.files();
    return { files: list.length, bytes: list.reduce((n, f) => n + f.size, 0), hits: this.hits, misses: this.misses, maxBytes: this.maxBytes };
  }

  clear() {
    fs.rmSync(this.dir, { recursive: true, force: true });
    this.memory.clear();
    this.memoryBytes = 0;
    this.total = 0;
    this.byOrigin.clear();
  }
}

/**
 * Hooks one tab's page into the cache. Returns a function that unhooks it.
 * dbg: webContents.debugger (attach, sendCommand, on/removeListener, isAttached, detach)
 */
function attach(dbg, cache) {
  try {
    if (dbg.isAttached()) return null; // something else is using it (Inspect); leave the tab alone
    dbg.attach('1.3');
  } catch {
    return null;
  }
  const send = (method, params) => dbg.sendCommand(method, params);
  const patterns = [];
  for (const h of HOSTS) {
    patterns.push({ urlPattern: `https://${h}/*`, requestStage: 'Request' });
    patterns.push({ urlPattern: `https://${h}/*`, requestStage: 'Response' });
  }
  const carryOn = (requestId) => send('Fetch.continueRequest', { requestId }).catch(() => {});

  const onMessage = async (_e, method, p) => {
    if (method !== 'Fetch.requestPaused') return;
    const { requestId, request } = p;
    try {
      // Before the request goes out: answer it from the cache if there's a copy.
      if (p.responseStatusCode == null && !p.responseErrorReason) {
        const hit = request.method === 'GET' && !lower(request.headers).range ? cache.get(request.url, request.headers) : null;
        if (!hit) return carryOn(requestId);
        return await send('Fetch.fulfillRequest', { requestId, responseCode: hit.status, responseHeaders: hit.headers, body: hit.body.toString('base64') });
      }
      // The response came back from Microsoft: keep a copy if it may be shared.
      const headers = p.responseHeaders || [];
      const sizeHeader = Number(lower(headers)['content-length'] || 0);
      if (p.responseErrorReason || !cacheable({ url: request.url, method: request.method, status: p.responseStatusCode, requestHeaders: request.headers, responseHeaders: headers, size: sizeHeader })) {
        return carryOn(requestId);
      }
      const r = await send('Fetch.getResponseBody', { requestId });
      const body = Buffer.from(r.body || '', r.base64Encoded ? 'base64' : 'utf8');
      // Once the body has been read, Chromium may not pass it on by itself, so the page is given
      // exactly what was read (already decoded, so without the compression headers).
      const served = headers.filter((h) => !DROP.has(String(h.name).toLowerCase()) || /^set-cookie/i.test(h.name));
      await send('Fetch.fulfillRequest', { requestId, responseCode: p.responseStatusCode, responseHeaders: served, body: body.toString('base64') });
      cache.put({ url: request.url, method: request.method, status: p.responseStatusCode, requestHeaders: request.headers, responseHeaders: headers, body });
    } catch {
      carryOn(requestId); // never leave a request waiting
    }
  };

  dbg.on('message', onMessage);
  send('Fetch.enable', { patterns }).catch(() => {});
  let done = false;
  const off = () => {
    if (done) return;
    done = true;
    dbg.removeListener('message', onMessage);
    try {
      if (dbg.isAttached()) dbg.detach();
    } catch {
      /* tab closed */
    }
  };
  dbg.once('detach', () => {
    done = true;
    dbg.removeListener('message', onMessage);
  });
  return off;
}

module.exports = { PageCache, attach, cacheable, keyFor, HOSTS };
