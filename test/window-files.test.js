'use strict';
// The window's code is plain scripts in src/renderer that share one set of names, loaded in
// order by index.html. These checks keep that safe: every file loaded once, core.js first and
// start.js last, every shared name declared in one place only, and every one of them used.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'src', 'renderer');
const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.js'));
const src = Object.fromEntries(files.map((f) => [f, fs.readFileSync(path.join(DIR, f), 'utf8')]));
const TOP = /^(?:async )?function\*? ?([A-Za-z_$][\w$]*)|^(?:const|let|class) ([A-Za-z_$][\w$]*)/gm;

test('window files: index.html loads each one once, core.js first and start.js last', () => {
  const html = fs.readFileSync(path.join(DIR, 'index.html'), 'utf8');
  const loaded = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]);
  assert.deepEqual([...loaded].sort(), [...files].sort(), 'every .js file in src/renderer is loaded, and nothing else');
  assert.equal(new Set(loaded).size, loaded.length, 'no file loaded twice');
  assert.equal(loaded[0], 'core.js');
  assert.equal(loaded[loaded.length - 1], 'start.js');
});

test('window files: each shared name is declared in one place', () => {
  const where = {};
  for (const f of files) for (const m of src[f].matchAll(TOP)) (where[m[1] || m[2]] = where[m[1] || m[2]] || []).push(f);
  const twice = Object.entries(where).filter(([, l]) => l.length > 1);
  assert.deepEqual(twice, [], 'declared more than once');
});

test('window files: every shared name is used somewhere', () => {
  // Without comments and the text of strings, so a name only mentioned in words doesn't count.
  const all = files.map((f) => src[f].replace(/\/\/[^\n]*/g, '')).join('\n');
  const unused = [];
  for (const f of files)
    for (const m of src[f].matchAll(TOP)) {
      const name = m[1] || m[2];
      const uses = all.match(new RegExp(`(?<![\\w$.])${name.replace(/\$/g, '\\$')}(?![\\w$])`, 'g')) || [];
      if (uses.length < 2) unused.push(`${name} (${f})`);
    }
  assert.deepEqual(unused, [], 'declared but never used');
});

test('window styles: index.html loads every file in styles/ once, base.css first', () => {
  const html = fs.readFileSync(path.join(DIR, 'index.html'), 'utf8');
  const loaded = [...html.matchAll(/<link rel="stylesheet" href="styles\/([^"]+)" \/>/g)].map((m) => m[1]);
  const onDisk = fs.readdirSync(path.join(DIR, 'styles')).filter((f) => f.endsWith('.css'));
  assert.deepEqual([...loaded].sort(), [...onDisk].sort());
  assert.equal(new Set(loaded).size, loaded.length);
  assert.equal(loaded[0], 'base.css');
  // Files are one folder down, so the font and icon are found with ../
  for (const f of onDisk)
    for (const m of fs.readFileSync(path.join(DIR, 'styles', f), 'utf8').matchAll(/url\(\s*['"]?([^'")]+)/g))
      assert.ok(m[1].startsWith('../') || m[1].startsWith('data:'), `${f}: ${m[1]}`);
});
