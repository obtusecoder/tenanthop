'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { isLoginUrl, buildScript } = require('../src/autofill');
const { cleanUserAgentForTest } = require('./helpers');

test('credentials only go to Microsoft sign-in pages over https', () => {
  assert.equal(isLoginUrl('https://login.microsoftonline.com/common/oauth2/authorize'), true);
  assert.equal(isLoginUrl('https://login.microsoft.com/x'), true);
  assert.equal(isLoginUrl('http://login.microsoftonline.com/'), false);
  assert.equal(isLoginUrl('https://login.microsoftonline.com.evil.com/'), false);
  assert.equal(isLoginUrl('https://evil.com/login.microsoftonline.com'), false);
  assert.equal(isLoginUrl('https://adfs.contoso.com/adfs/ls'), false);
  assert.equal(isLoginUrl('not a url'), false);
});

test('fill script is valid JavaScript whatever the password contains', () => {
  for (const pw of ['plain', 'quo"te\'s', '</script><script>alert(1)</script>', 'back\\slash', 'line\nbreak sep', '${template}`']) {
    const code = buildScript({ email: 'a@b.com', password: pw });
    assert.doesNotThrow(() => new vm.Script(code), `failed for ${JSON.stringify(pw)}`);
    // The password is embedded as a JSON string literal, never as code.
    assert.ok(code.includes(JSON.stringify({ email: 'a@b.com', password: pw })));
  }
});

test('user agent no longer mentions Electron', () => {
  const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) TenantHop/1.0.0 Chrome/142.0.0.0 Electron/39.2.0 Safari/537.36';
  assert.equal(cleanUserAgentForTest(ua), 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36');
});
