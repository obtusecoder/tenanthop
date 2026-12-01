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

test('"Signing in…" screen: page appears at the right moment', () => {
  const { shouldReveal } = require('../src/autofill');
  const base = { seen: { login: true, email: false, pw: false }, hasPassword: true, onLoginPage: true, loading: false, elapsedMs: 2000 };
  const r = (o) => ({ email: false, pw: false, errored: false, idleMs: 0, pending: false, ...o });

  // Still filling in: stay hidden.
  assert.equal(shouldReveal({ ...base, report: r({ pending: true }) }), false);
  assert.equal(shouldReveal({ ...base, report: null }), false, 'script not injected yet');
  assert.equal(shouldReveal({ ...base, loading: true, report: r({ idleMs: 9000 }) }), false, 'page still loading');
  // Between the email and password steps: wait.
  assert.equal(shouldReveal({ ...base, seen: { login: true, email: true, pw: false }, report: r({ idleMs: 1500 }) }), false);
  // Password sent, page quiet for 1s: 2FA is waiting.
  assert.equal(shouldReveal({ ...base, seen: { login: true, email: true, pw: true }, report: r({ idleMs: 1100 }) }), true);
  // Wrong password: show straight away.
  assert.equal(shouldReveal({ ...base, report: r({ errored: true }) }), true);
  // No password saved: show soon after the email step.
  assert.equal(shouldReveal({ ...base, hasPassword: false, seen: { login: true, email: true, pw: false }, report: r({ idleMs: 1100 }) }), true);
  // Passwordless sign-in prompt (no password box ever appears).
  assert.equal(shouldReveal({ ...base, seen: { login: true, email: true, pw: false }, report: r({ idleMs: 4100 }) }), true);
  // Before reaching Microsoft's sign-in page (redirecting from the admin centre): wait.
  assert.equal(shouldReveal({ ...base, onLoginPage: false, seen: { login: false }, report: null }), false);
  // Left the sign-in page after it: signed in, or the tenant's own sign-in system.
  assert.equal(shouldReveal({ ...base, onLoginPage: false, report: null }), true);
  // Never longer than 15 seconds.
  assert.equal(shouldReveal({ ...base, elapsedMs: 15000, report: r({ pending: true }) }), true);
});
