'use strict';
// Every request the window makes must be on the bridge's list (preload.js), or it fails in the
// real app with "api[name] is not a function". The screen checks use a stand-in bridge, so
// they can't catch this; this test can. Also checks each one has a handler in the main process.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const src = path.join(__dirname, '..', 'src');
const read = (f) => fs.readFileSync(path.join(src, f), 'utf8');

test('every window request is allowed by the bridge and handled by the main process', () => {
  const pre = read('preload.js');
  const allowed = new Set([...pre.matchAll(/'([a-z]+:[A-Za-z]+)'/g)].map((m) => m[1]));
  const handled = new Set([...read('main/ipc.js').matchAll(/handle\('([^']+)'/g)].map((m) => m[1]));
  const used = new Set();
  for (const f of fs.readdirSync(path.join(src, 'renderer')).filter((x) => x.endsWith('.js'))) {
    for (const m of read(`renderer/${f}`).matchAll(/\bcall\('([a-z]+:[A-Za-z]+)'/g)) used.add(m[1]);
  }
  assert.ok(used.size > 50, `found ${used.size} requests`);
  assert.deepEqual([...used].filter((x) => !allowed.has(x)), [], 'not on the bridge list in preload.js');
  assert.deepEqual([...used].filter((x) => !handled.has(x)), [], 'no handler in main/ipc.js');
});
