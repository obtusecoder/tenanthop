'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { plural } = require('../src/words');

test('plural: a count and the word that goes with it', () => {
  assert.equal(plural(0, 'tenant'), '0 tenants');
  assert.equal(plural(1, 'tenant'), '1 tenant');
  assert.equal(plural(2, 'mailbox', 'mailboxes'), '2 mailboxes');
  assert.equal(plural(1, 'mailbox', 'mailboxes'), '1 mailbox');
});

test('plural: the window has the same one', () => {
  const line = (f) => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8').split('\n').find((l) => l.startsWith('const plural = '));
  assert.ok(line('words.js'));
  assert.equal(line('renderer/core.js'), line('words.js'));
});
