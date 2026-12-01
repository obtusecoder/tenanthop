'use strict';
// Loads tab-preload.js with a stand-in for Electron and checks the passkey switch.
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');
const path = require('path');

function loadWithArgs(args) {
  const calls = [];
  const fakeElectron = {
    contextBridge: { executeInMainWorld: (o) => calls.push(o.func.name) },
    webFrame: { executeJavaScript: () => calls.push('fallback') },
  };
  const realLoad = Module._load;
  const realArgv = process.argv;
  Module._load = function (request, ...rest) {
    return request === 'electron' ? fakeElectron : realLoad.call(this, request, ...rest);
  };
  process.argv = ['electron', ...args];
  const file = path.join(__dirname, '..', 'src', 'tab-preload.js');
  delete require.cache[file];
  try {
    require(file);
  } finally {
    Module._load = realLoad;
    process.argv = realArgv;
  }
  return calls;
}

test('passkeys are turned off by default and when the setting is off', () => {
  assert.deepEqual(loadWithArgs([]), ['turnOffPasskeys']);
  assert.deepEqual(loadWithArgs(['--tenanthop-passkeys=off']), ['turnOffPasskeys']);
});

test('passkeys are left alone when the setting is on', () => {
  assert.deepEqual(loadWithArgs(['--tenanthop-passkeys=on']), []);
});
