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
  for (const pw of ['plain', 'quo"te\'s', '</script><script>alert(1)</script>', 'back\\slash', 'line\nbreak sep', '$' + '{template}`']) { // the last looks like a template, on purpose
    const code = buildScript({ email: 'a@b.com', password: pw });
    assert.doesNotThrow(() => new vm.Script(code), `failed for ${JSON.stringify(pw)}`);
    // The password is embedded as a JSON string literal, never as code.
    assert.ok(code.includes(JSON.stringify({ email: 'a@b.com', password: pw, passkey: false })));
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

test('login hint: skips the email screen on Microsoft sign-in addresses only', () => {
  const { addLoginHint } = require('../src/autofill');
  const v2 = 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=abc&redirect_uri=https%3A%2F%2Fadmin.cloud.microsoft%2F';
  const out = new URL(addLoginHint(v2, 'admin@contoso.onmicrosoft.com'));
  assert.equal(out.searchParams.get('login_hint'), 'admin@contoso.onmicrosoft.com');
  assert.equal(out.searchParams.get('client_id'), 'abc', 'other settings kept');
  assert.equal(out.searchParams.get('redirect_uri'), 'https://admin.cloud.microsoft/');

  const v1 = 'https://login.microsoftonline.com/contoso.onmicrosoft.com/oauth2/authorize?client_id=x';
  assert.ok(addLoginHint(v1, 'a@b.com').includes('login_hint=a%40b.com'));
  assert.ok(addLoginHint('https://login.microsoft.com/common/oauth2/v2.0/authorize?x=1', 'a@b.com'));

  // Left alone:
  assert.equal(addLoginHint(v2 + '&login_hint=other%40x.com', 'a@b.com'), null, 'already has a hint');
  assert.equal(addLoginHint(v2 + '&prompt=select_account', 'a@b.com'), null, 'account picker');
  assert.equal(addLoginHint(v2 + '&prompt=login', 'a@b.com'), null, 'forced sign-in');
  assert.equal(addLoginHint(v2, ''), null, 'no email saved');
  assert.equal(addLoginHint(v2, 'not an email'), null);
  assert.equal(addLoginHint('https://login.microsoftonline.com/common/login', 'a@b.com'), null, 'not a sign-in start');
  assert.equal(addLoginHint('https://login.microsoftonline.com/common/SAS/ProcessAuth', 'a@b.com'), null);
  assert.equal(addLoginHint('https://evil.com/common/oauth2/v2.0/authorize', 'a@b.com'), null, 'other sites');
  assert.equal(addLoginHint('http://login.microsoftonline.com/common/oauth2/v2.0/authorize', 'a@b.com'), null, 'not https');
  // Running it twice changes nothing the second time (no redirect loop).
  assert.equal(addLoginHint(addLoginHint(v2, 'a@b.com'), 'a@b.com'), null);
});

test('"Signing in…" screen: shows the page quickly when there is nothing to fill', () => {
  const { shouldReveal } = require('../src/autofill');
  const base = { seen: { login: true, email: false, pw: false }, onLoginPage: true, loading: false, elapsedMs: 3000 };
  const r = (o) => ({ email: false, pw: false, errored: false, idleMs: 0, pending: false, ...o });
  // Email screen skipped, no password saved: user types it.
  assert.equal(shouldReveal({ ...base, hasPassword: false, report: r({ idleMs: 2600 }) }), true);
  assert.equal(shouldReveal({ ...base, hasPassword: false, report: r({ idleMs: 1000 }) }), false, 'give the page a moment to appear');
  // Email screen skipped, password box showing: TenantHop is about to fill it.
  assert.equal(shouldReveal({ ...base, hasPassword: true, report: r({ idleMs: 5000, pending: true }) }), false);
});
