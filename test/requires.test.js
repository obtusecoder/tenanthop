'use strict';
// Every relative require() in the app, at the top of a file or inside a function, points at a
// file that exists. (A path written for one folder breaks quietly when code moves to another.)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', 'src');
const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : e.name.endsWith('.js') ? [path.join(dir, e.name)] : []));

test('every relative require in src/ points at a file that exists', () => {
  const broken = [];
  for (const f of files(SRC)) {
    if (f.includes(`${path.sep}renderer${path.sep}`)) continue; // the window has no require()
    for (const m of fs.readFileSync(f, 'utf8').matchAll(/require\('(\.{1,2}\/[^']+)'\)/g)) {
      const target = path.resolve(path.dirname(f), m[1]);
      if (![target, `${target}.js`, `${target}.json`, path.join(target, 'index.js')].some((p) => fs.existsSync(p) && fs.statSync(p).isFile())) broken.push(`${path.relative(SRC, f)}: ${m[1]}`);
    }
  }
  assert.deepEqual(broken, []);
});
