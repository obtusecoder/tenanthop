'use strict';
// A stand-in for Electron, so the main process's parts can be loaded in plain Node by
// test/main-parts.test.js. Every property is a function that returns another stand-in; the app
// never becomes "ready", so nothing actually starts.
const os = require('os');
const path = require('path');

function make(name) {
  return new Proxy(function () {}, {
    get(_t, k) {
      if (k === Symbol.toPrimitive) return () => '';
      if (k === 'then') return undefined;
      if (k === 'getPath') return () => path.join(os.tmpdir(), 'tenanthop-fake-electron');
      if (k === 'whenReady') return () => new Promise(() => {});
      if (k === 'requestSingleInstanceLock') return () => true;
      if (k === 'isEncryptionAvailable') return () => false;
      return make(`${name}.${String(k)}`);
    },
    apply: () => make(`${name}()`),
    construct: () => make(`new ${name}`),
  });
}

module.exports = make('electron');
