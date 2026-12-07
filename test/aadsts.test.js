const test = require('node:test');
const assert = require('node:assert');
const oauth = require('../src/report/oauth');

test('finds the AADSTS code in an error', () => {
  assert.strictEqual(oauth.aadstsCode("AADSTS90002: Tenant 'example.com' not found."), 'AADSTS90002');
  assert.strictEqual(oauth.aadstsCode('nothing here'), '');
  assert.match(oauth.describeSignInError('error', 'AADSTS90002: Tenant not found'), /couldn't find this tenant/);
});
