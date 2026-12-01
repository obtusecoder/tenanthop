'use strict';
// Builds the small script that fills in the Microsoft sign-in page.
//
// It runs in an "isolated world": it can see and change the page, but the
// page's own scripts cannot see it or the credentials it carries.
// It only ever runs on Microsoft's sign-in hosts (checked in main.js).
//
// What it does, step by step:
//   1. Email page  -> types the admin email and presses Next.
//   2. Password    -> types the password and presses Sign in.
//   3. 2FA         -> does nothing. You approve the Authenticator prompt,
//                     type the app code, or type the text-message code yourself.
//   4. "Stay signed in?" -> presses No (the session is thrown away on close anyway).
// If Microsoft shows an error (wrong password etc.) it stops and leaves it to you.

const LOGIN_HOSTS = new Set(['login.microsoftonline.com', 'login.microsoft.com']);

function isLoginUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && LOGIN_HOSTS.has(u.hostname);
  } catch {
    return false;
  }
}

function buildScript({ email, password }) {
  const cfg = JSON.stringify({ email: email || '', password: password || '' });
  return `(() => {
  const cfg = ${cfg};
  if (window.__tenantHop) { window.__tenantHop.cfg = cfg; return; }
  const st = window.__tenantHop = { cfg, email: false, pw: false, kmsi: false };
  const shown = (el) => !!el && !el.disabled && el.offsetParent !== null;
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
    if (shown(err)) return clearInterval(timer);

    const emailBox = document.querySelector('input[name="loginfmt"]');
    if (!st.email && st.cfg.email && shown(emailBox)) {
      st.email = true;
      if (emailBox.value.trim().toLowerCase() !== st.cfg.email.toLowerCase()) setValue(emailBox, st.cfg.email);
      setTimeout(pressNext, 250);
      return;
    }
    const pwBox = document.querySelector('input[name="passwd"]');
    if (!st.pw && st.cfg.password && shown(pwBox)) {
      st.pw = true;
      setValue(pwBox, st.cfg.password);
      st.cfg.password = '';
      setTimeout(pressNext, 250);
      return;
    }
    const kmsi = document.querySelector('#KmsiCheckboxField, #KmsiDescription, [data-report-value="Kmsi"]');
    const noBtn = document.querySelector('#idBtn_Back');
    if (!st.kmsi && kmsi && shown(noBtn)) {
      st.kmsi = true;
      noBtn.click();
    }
  }, 400);
})();`;
}

module.exports = { isLoginUrl, buildScript, LOGIN_HOSTS };
