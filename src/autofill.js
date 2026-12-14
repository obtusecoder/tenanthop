'use strict';
// Builds the small script that fills in the Microsoft sign-in page.
//
// It runs in an "isolated world": it can see and change the page, but the
// page's own scripts cannot see it or the credentials it carries.
// It only ever runs on Microsoft's sign-in hosts (checked in main/tabs.js).
//
// What it does, step by step:
//   1. Email page  -> types the admin email and presses Next.
//   2. Password    -> types the password and presses Sign in.
//   3. 2FA         -> does nothing. You approve the Authenticator prompt,
//                     type the app code, or type the text-message code yourself.
//   4. "Stay signed in?" -> presses No (the session is thrown away on close anyway).
// If Microsoft shows an error (wrong password etc.) it stops and leaves it to you.
// A wrong saved password is reported back (pwRejected), so TenantHop can ask for the new one.
// Passkey accounts: only the email is typed. If Microsoft shows the password box anyway, the
// script presses its "face, fingerprint, PIN or security key" link once, so Windows asks for
// the passkey.

const LOGIN_HOSTS = new Set(['login.microsoftonline.com', 'login.microsoft.com']);

function isLoginUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && LOGIN_HOSTS.has(u.hostname);
  } catch {
    return false;
  }
}

// Microsoft's link from the password box to passkey / security key sign-in.
const PASSKEY_LINK = /face, fingerprint, PIN or security key|passkey|security key/i;

function buildScript({ email, password, passkey = false }) {
  const cfg = JSON.stringify({ email: email || '', password: password || '', passkey: !!passkey });
  return `(() => {
  const cfg = ${cfg};
  if (window.__tenantHop) { window.__tenantHop.cfg = cfg; return; }
  const st = window.__tenantHop = { cfg, email: false, pw: false, kmsi: false, fido: false, errored: false, last: Date.now() };
  // Lets TenantHop ask "is it your turn yet?" so it knows when to show the page.
  st.report = () => ({
    email: st.email,
    pw: st.pw,
    errored: st.errored,
    pwRejected: st.pw && pwErrorShown(),
    idleMs: Date.now() - st.last,
    pending:
      (!st.email && !!st.cfg.email && shown(document.querySelector('input[name="loginfmt"]'))) ||
      (!st.pw && !!st.cfg.password && shown(document.querySelector('input[name="passwd"]'))),
  });
  const shown = (el) => !!el && !el.disabled && el.offsetParent !== null;
  // Microsoft's "Your account or password is incorrect" message under the password box.
  const pwErrorShown = () => {
    if (shown(document.querySelector('#passwordError'))) return true;
    const alerts = [...document.querySelectorAll('[role="alert"], #idTD_Error, .alert-error')].filter(shown);
    return alerts.some((a) => /password/i.test(a.textContent || '')) && shown(document.querySelector('input[name="passwd"]'));
  };
  const setValue = (el, v) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    el.focus();
    setter.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const pressNext = () => {
    const b = document.querySelector('#idSIButton9');
    if (shown(b)) b.click();
  };
  let tries = 0;
  const timer = setInterval(() => {
    tries++;
    if (tries > 240) return clearInterval(timer); // give up after ~2 minutes
    const err = document.querySelector('#usernameError, #passwordError, #idTD_Error');
    if (shown(err)) {
      st.errored = true;
      return clearInterval(timer);
    }

    const emailBox = document.querySelector('input[name="loginfmt"]');
    if (!st.email && st.cfg.email && shown(emailBox)) {
      st.email = true;
      st.last = Date.now();
      if (emailBox.value.trim().toLowerCase() !== st.cfg.email.toLowerCase()) setValue(emailBox, st.cfg.email);
      setTimeout(pressNext, 250);
      return;
    }
    const pwBox = document.querySelector('input[name="passwd"]');
    if (st.cfg.passkey && !st.fido && shown(pwBox)) {
      const re = ${PASSKEY_LINK.toString()};
      const link = [...document.querySelectorAll('a, [role="link"], button')].find((el) => shown(el) && re.test(el.textContent || ''));
      if (link) {
        st.fido = true;
        st.last = Date.now();
        link.click();
        return;
      }
    }
    if (!st.pw && st.cfg.password && shown(pwBox)) {
      st.pw = true;
      st.last = Date.now();
      setValue(pwBox, st.cfg.password);
      st.cfg.password = '';
      setTimeout(pressNext, 250);
      return;
    }
    const kmsi = document.querySelector('#KmsiCheckboxField, #KmsiDescription, [data-report-value="Kmsi"]');
    const noBtn = document.querySelector('#idBtn_Back');
    if (!st.kmsi && kmsi && shown(noBtn)) {
      st.kmsi = true;
      st.last = Date.now();
      noBtn.click();
    }
  }, 400);
})();`;
}

// Asked every few hundred milliseconds while the "Signing in…" screen is up.
const REPORT_SCRIPT = 'window.__tenantHop && window.__tenantHop.report ? window.__tenantHop.report() : null';

// When to show the page again. `seen` remembers what happened across page loads.
//   - Microsoft shows an error                      -> show it now
//   - password sent and nothing happening for 1s    -> 2FA (or similar) is waiting for you
//   - email sent, no password step, idle for 4s     -> e.g. passwordless sign-in prompt
//   - nothing for us to fill in for 2.5s            -> e.g. email screen skipped by the login
//                                                      hint and no password saved, or a passkey
//                                                      / phone sign-in prompt
//   - we left Microsoft's sign-in page              -> signed in, or the tenant's own sign-in system
//   - 15 seconds have passed                        -> never keep you waiting longer than that
function shouldReveal({ report, seen, hasPassword, onLoginPage, loading, elapsedMs }) {
  if (elapsedMs >= 15000) return true;
  if (!onLoginPage) return seen.login && !loading;
  if (report && report.errored) return true;
  if (loading || !report || report.pending) return false;
  if (seen.pw) return report.idleMs >= 1000;
  if (seen.email) return report.idleMs >= (hasPassword ? 4000 : 1000);
  return report.idleMs >= 2500;
}

// Microsoft's sign-in addresses that start a sign-in (OAuth "authorize").
const AUTHORIZE_PATH = /^\/[^/]+\/oauth2\/(v2\.0\/)?authorize$/i;

/**
 * Adds the admin email as a "login hint" to a Microsoft sign-in address, so
 * Microsoft skips the "enter your email" screen and goes straight to the next step.
 * Returns the new address, or null when nothing should change (not a sign-in
 * address, already has a hint, or no email saved).
 */
function addLoginHint(url, email) {
  const hint = String(email || '').trim();
  if (!hint || !/^[^\s@]+@[^\s@]+$/.test(hint)) return null;
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || !LOGIN_HOSTS.has(u.hostname) || !AUTHORIZE_PATH.test(u.pathname)) return null;
  if (u.searchParams.has('login_hint')) return null;
  // "Pick an account" and "sign in again" requests are left as Microsoft sent them.
  const prompt = (u.searchParams.get('prompt') || '').toLowerCase();
  if (prompt === 'select_account' || prompt === 'login') return null;
  u.searchParams.set('login_hint', hint);
  return u.toString();
}

module.exports = { isLoginUrl, buildScript, shouldReveal, addLoginHint, REPORT_SCRIPT, LOGIN_HOSTS };
