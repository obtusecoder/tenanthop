'use strict';
// The main process is split into parts (src/main/*.js) that use each other as Module.name.
// This loads them all, as src/main.js does, against a stand-in for Electron, and checks every
// name one part uses from another is really exported by it. A part that failed to load, or a
// name that was renamed or not exported, fails here instead of in the running app.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Module = require('module');

const SRC = path.join(__dirname, '..', 'src');
const PARTS = { Setup: 'setup', MainWindow: 'window', Tabs: 'tabs', Ps: 'ps', TabActions: 'tab-actions', Safety: 'safety', BackupJobs: 'backup-jobs', AppUpdates: 'app-updates', ReportRuns: 'report-runs', ReportFiles: 'report-files', Mail: 'mail', Ipc: 'ipc' };

function withFakeElectron(fn) {
  const resolve = Module._resolveFilename;
  Module._resolveFilename = function (request, ...rest) {
    if (request === 'electron') return path.join(__dirname, 'fake-electron', 'index.js');
    return resolve.call(this, request, ...rest);
  };
  try {
    return fn();
  } finally {
    Module._resolveFilename = resolve;
  }
}

test('main process: every part loads, and every name a part uses from another is exported', () => {
  withFakeElectron(() => require(path.join(SRC, 'main.js')));
  const files = ['main.js', ...fs.readdirSync(path.join(SRC, 'main')).map((f) => `main/${f}`)];
  const missing = [];
  for (const f of files) {
    const text = fs.readFileSync(path.join(SRC, f), 'utf8');
    for (const m of text.matchAll(/\b([A-Z][A-Za-z]+)\.([A-Za-z_$][\w$]*)/g)) {
      if (!PARTS[m[1]]) continue;
      const part = require(path.join(SRC, 'main', `${PARTS[m[1]]}.js`));
      if (!(m[2] in part)) missing.push(`${f}: ${m[0]}`);
    }
  }
  assert.deepEqual([...new Set(missing)], []);
});

test('main process: every part is loaded by main.js, in order', () => {
  const main = fs.readFileSync(path.join(SRC, 'main.js'), 'utf8');
  const loaded = [...main.matchAll(/require\('\.\/main\/([a-z-]+)'\)/g)].map((m) => m[1]);
  const onDisk = fs.readdirSync(path.join(SRC, 'main')).map((f) => f.replace(/\.js$/, ''));
  assert.deepEqual([...loaded].sort(), [...onDisk].sort());
  assert.equal(loaded[0], 'state');
  assert.equal(loaded[1], 'setup');
});

test('main process: paths to the app\'s files start from src/, not the part\'s own folder', () => {
  // The parts are in src/main/; preload.js, renderer/, changelog.json and the rest are in src/.
  for (const f of fs.readdirSync(path.join(SRC, 'main'))) {
    const text = fs.readFileSync(path.join(SRC, 'main', f), 'utf8');
    const uses = text.split('\n').filter((l) => l.includes('__dirname'));
    for (const l of uses) assert.match(l, /^const SRC_DIR = path\.join\(__dirname, '\.\.'\);/, `${f}: ${l.trim()}`);
  }
});
