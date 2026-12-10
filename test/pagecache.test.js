'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { PageCache, attach, cacheable } = require('../src/pagecache');

const NOW = Date.parse('2026-12-09T12:00:00Z');
const JS = 'https://res.cdn.office.net/admincenter/admin-main/2026.12.1/app.8f3a.js';
const year = { 'Content-Type': 'application/javascript', 'Cache-Control': 'public, max-age=31536000, immutable' };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'th-pc-'));

test('page cache: only public, long-lived page code is kept', () => {
  const ok = (o) => cacheable({ url: JS, status: 200, responseHeaders: year, now: NOW, ...o }) > 0;
  assert.ok(ok({}));
  assert.ok(!ok({ responseHeaders: { ...year, 'Set-Cookie': 'a=b' } }), 'sets a cookie');
  assert.ok(!ok({ responseHeaders: { ...year, 'Cache-Control': 'private, max-age=31536000' } }), 'private');
  assert.ok(!ok({ responseHeaders: { ...year, 'Cache-Control': 'public, max-age=600' } }), 'short-lived');
  assert.ok(!ok({ responseHeaders: { ...year, 'Content-Type': 'text/html' } }), 'a page');
  assert.ok(!ok({ responseHeaders: { ...year, 'Content-Type': 'application/json' } }), 'data');
  assert.ok(!ok({ responseHeaders: { ...year, Vary: 'Cookie' } }), 'differs per person');
  assert.ok(!ok({ requestHeaders: { Authorization: 'Bearer x' } }), 'signed-in request');
  assert.ok(!ok({ requestHeaders: { Range: 'bytes=0-10' } }), 'part of a file');
  assert.ok(!ok({ url: `${JS}?sig=abc` }), 'signed URL');
  assert.ok(!ok({ status: 206 }));
  assert.ok(!ok({ method: 'POST' }));
  assert.ok(!ok({ url: JS.replace('https', 'http') }));
});

test('page cache: encrypted on disk, shared, unreadable without the key, and trimmed', () => {
  const dir = tmp();
  let key = crypto.randomBytes(32);
  const c = new PageCache({ dir, getKey: () => key, maxBytes: 3000 });
  const body = Buffer.from('console.log("admin centre code")');
  assert.ok(c.put({ url: JS, method: 'GET', status: 200, requestHeaders: {}, responseHeaders: { ...year, 'Content-Encoding': 'br', 'Access-Control-Allow-Origin': '*' }, body, now: NOW }));
  const files = c.files();
  assert.equal(files.length, 1);
  const raw = fs.readFileSync(path.join(dir, files[0].name.slice(0, 2), files[0].name));
  assert.ok(!raw.includes(Buffer.from('admin centre')), 'not readable on disk');
  assert.ok(!raw.includes(Buffer.from('res.cdn.office.net')), 'the address is encrypted too');
  // A second cache (another tab, or after a restart) gets the same file.
  const c2 = new PageCache({ dir, getKey: () => key });
  const hit = c2.get(JS, {}, NOW + 1000);
  assert.equal(hit.body.toString(), body.toString());
  const names = hit.headers.map((h) => h.name);
  assert.ok(names.includes('access-control-allow-origin'));
  assert.ok(!names.includes('content-encoding'), 'served decoded, so no encoding header');
  assert.equal(c2.get(JS, {}, NOW + 400 * 864e5), null, 'past its expiry');
  // Locked vault: nothing is read or kept.
  key = null;
  assert.equal(c.get(JS, {}, NOW), null);
  assert.equal(c.put({ url: JS, status: 200, responseHeaders: year, body, now: NOW }), false);
  // Another key (a new vault): old files are dropped, not trusted.
  key = crypto.randomBytes(32);
  c.memory.clear();
  assert.equal(c.get(JS, {}, NOW), null);
  // Over the limit: the least recently used go first.
  for (let i = 0; i < 6; i++) c.put({ url: `${JS}?v=${i}`, status: 200, responseHeaders: year, body: Buffer.alloc(800, i), now: NOW + i });
  assert.ok(c.stats().bytes <= 3000);
  assert.ok(c.get(`${JS}?v=5`, {}, NOW), 'the newest is kept');
  c.clear();
  assert.equal(c.stats().files, 0);
});

// A stand-in for webContents.debugger.
function fakeDebugger(network) {
  const d = new EventEmitter();
  d.attached = false;
  d.sent = [];
  d.isAttached = () => d.attached;
  d.attach = () => (d.attached = true);
  d.detach = () => (d.attached = false);
  d.sendCommand = async (method, params) => {
    d.sent.push([method, params]);
    if (method === 'Fetch.getResponseBody') return { body: Buffer.from(network.body).toString('base64'), base64Encoded: true };
    return {};
  };
  d.pause = (p) => d.emit('message', {}, 'Fetch.requestPaused', p);
  return d;
}
const tick = () => new Promise((r) => setTimeout(r, 30));

test('page cache: a tab downloads once, another tab is answered from the cache', async () => {
  const key = crypto.randomBytes(32);
  const cache = new PageCache({ dir: tmp(), getKey: () => key });
  const req = { url: JS, method: 'GET', headers: { Origin: 'https://admin.microsoft.com' } };
  const resHeaders = Object.entries(year).map(([name, value]) => ({ name, value }));

  const tab1 = fakeDebugger({ body: 'the code' });
  const off1 = attach(tab1, cache);
  assert.ok(off1 && tab1.attached);
  const enable = tab1.sent.find(([m]) => m === 'Fetch.enable')[1];
  assert.ok(enable.patterns.every((p) => /^https:\/\/[^/]+\/\*$/.test(p.urlPattern)), 'only Microsoft content servers');
  assert.ok(!enable.patterns.some((p) => /login\.microsoftonline|admin\.microsoft\.com/.test(p.urlPattern)), 'sign-in and tenant data untouched');
  tab1.pause({ requestId: '1', request: req });
  await tick();
  assert.deepEqual(tab1.sent.at(-1), ['Fetch.continueRequest', { requestId: '1' }], 'not cached yet: goes to Microsoft');
  tab1.pause({ requestId: '1', request: req, responseStatusCode: 200, responseHeaders: [...resHeaders, { name: 'Content-Encoding', value: 'br' }] });
  await tick();
  assert.equal(cache.stats().files, 1);
  // The page gets exactly the body that was read, not a response whose body was already taken.
  const [m1, p1] = tab1.sent.at(-1);
  assert.equal(m1, 'Fetch.fulfillRequest');
  assert.equal(Buffer.from(p1.body, 'base64').toString(), 'the code');
  assert.ok(!p1.responseHeaders.some((h) => /content-encoding/i.test(h.name)), 'decoded body, so no compression header');
  assert.equal(tab1.sent.filter(([m, x]) => m === 'Fetch.continueRequest' && x.requestId === '1').length, 1, 'only let through before the response, never after its body was read');

  const tab2 = fakeDebugger({ body: 'unused' });
  attach(tab2, cache);
  tab2.pause({ requestId: '9', request: req });
  await tick();
  const [m, p] = tab2.sent.at(-1);
  assert.equal(m, 'Fetch.fulfillRequest');
  assert.equal(Buffer.from(p.body, 'base64').toString(), 'the code');
  assert.equal(p.responseCode, 200);

  // A response that mustn't be shared is passed on and not kept.
  tab2.pause({ requestId: '10', request: { ...req, url: `${JS}x` }, responseStatusCode: 200, responseHeaders: [...resHeaders, { name: 'Set-Cookie', value: 'x=1' }] });
  await tick();
  assert.deepEqual(tab2.sent.at(-1), ['Fetch.continueRequest', { requestId: '10' }]);
  assert.equal(cache.stats().files, 1);

  // Something else already using the tab (Inspect): left alone.
  const busy = fakeDebugger({});
  busy.attached = true;
  assert.equal(attach(busy, cache), null);
  off1();
  assert.equal(tab1.attached, false);
});
