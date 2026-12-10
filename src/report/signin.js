'use strict';
// Gets report access tokens for one tenant, using that tenant's private tab session.
// Because the tab is already signed in, Microsoft normally answers straight away and
// the sign-in window is never seen. It only appears when Microsoft needs you: the
// one-time permissions screen, MFA again, or picking an account.

const path = require('path');
const crypto = require('crypto');
const { BrowserWindow, net } = require('electron');
const oauth = require('./oauth');

const REVEAL_AFTER_MS = 2500;
const GIVE_UP_MS = 10 * 60 * 1000;

function attempt({ ses, parent, title, tenant, loginHint, client, redirectUri, allowPasskeys, job, quiet }) {
  const { verifier, challenge } = oauth.pkcePair();
  const state = crypto.randomBytes(16).toString('hex');
  const url = oauth.authorizeUrl({ tenant, clientId: client.clientId, scope: client.scope, redirectUri, state, challenge, loginHint });

  return new Promise((resolve, reject) => {
    const w = new BrowserWindow({
      parent,
      show: false,
      width: 480,
      height: 640,
      minimizable: false,
      maximizable: false,
      autoHideMenuBar: true,
      title,
      backgroundColor: '#ffffff',
      webPreferences: {
        session: ses,
        preload: path.join(__dirname, '..', 'tab-preload.js'),
        additionalArguments: [`--tenanthop-passkeys=${allowPasskeys ? 'on' : 'off'}`],
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        spellcheck: false,
      },
    });
    w.setMenu(null);
    if (job) job.abort = () => !w.isDestroyed() && w.destroy(); // locking or cancelling closes it
    const wc = w.webContents;
    let done = false;
    let revealTimer = null;

    const finish = (fn, value) => {
      if (done) return;
      done = true;
      clearTimeout(revealTimer);
      clearTimeout(giveUp);
      if (!w.isDestroyed()) w.destroy();
      fn(value);
    };
    const giveUp = setTimeout(() => finish(reject, new Error('REPORT_SIGNIN_TIMEOUT')), GIVE_UP_MS);

    const check = (target, e) => {
      const r = oauth.parseRedirect(target, redirectUri, state);
      if (!r) return false;
      if (e && typeof e.preventDefault === 'function') e.preventDefault(); // never actually load the reply address
      if (r.code) finish(resolve, { code: r.code, verifier, redirectUri });
      else {
        const err = new Error('REPORT_SIGNIN_REFUSED');
        err.detail = oauth.describeSignInError(r.error, r.description);
        err.aadsts = oauth.aadstsCode(r.description);
        finish(reject, err);
      }
      return true;
    };
    // Event objects changed shape between Electron versions; accept both.
    const urlOf = (e, legacy) => (e && typeof e.url === 'string' ? e.url : legacy);
    wc.on('will-redirect', (e, legacy) => check(urlOf(e, legacy), e));
    wc.on('will-navigate', (e, legacy) => check(urlOf(e, legacy), e));
    wc.on('will-frame-navigate', (e) => e && e.isMainFrame && check(e.url, e));
    wc.on('did-start-navigation', (e, legacy) => check(urlOf(e, legacy)));
    wc.on('did-fail-load', (_e, _code, _desc, validatedURL, isMainFrame) => isMainFrame && check(validatedURL));
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));

    wc.on('did-finish-load', async () => {
      if (done) return;
      // Microsoft shows an error page (not a redirect) when it doesn't accept the reply address.
      const text = await wc
        .executeJavaScriptInIsolatedWorld(998, [{ code: '(document.body && document.body.innerText || "").slice(0, 4000)' }])
        .catch(() => '');
      if (done) return;
      if (/AADSTS50011|AADSTS500113/.test(text)) return finish(resolve, { retry: true });
      const m = /AADSTS\d+[^\n]*/.exec(text);
      if (m && !/AADSTS50058/.test(m[0])) {
        // A real error page: show it briefly in the error message instead of a blank window.
        const err = new Error('REPORT_SIGNIN_REFUSED');
        err.detail = oauth.describeSignInError('error', m[0]);
        err.aadsts = oauth.aadstsCode(m[0]);
        return finish(reject, err);
      }
      if (!revealTimer) {
        revealTimer = setTimeout(() => {
          if (quiet) return finish(reject, Object.assign(new Error('REPORT_SIGNIN_NEEDS_YOU'), { detail: 'Microsoft wanted you to sign in again for this part.' }));
          if (!done && !w.isDestroyed()) {
            w.show();
            w.focus();
          }
        }, REVEAL_AFTER_MS);
      }
    });
    w.on('closed', () => finish(reject, new Error('REPORT_SIGNIN_CANCELLED')));

    wc.loadURL(url).catch(() => {
      /* redirects to the reply address are cancelled on purpose; handled above */
    });
  });
}

/**
 * @param {'graph'|'exchange'|'billing'} which
 * quiet: give up instead of showing the window when Microsoft needs you (for optional parts).
 * @returns {Promise<{accessToken, expiresAt, tid, upn}>}
 */
async function getToken(which, { ses, parent, tenantName, tenant, loginHint, allowPasskeys, job, quiet = false, scope = '', purpose = 'run the report' }) {
  // scope: other permissions than the usual ones (PowerShell jobs ask for what the job needs).
  const client = scope ? { ...oauth.CLIENTS[which], scope } : oauth.CLIENTS[which];
  const title = `Sign in to ${purpose} for ${tenantName}`;
  for (const redirectUri of client.redirects) {
    if (job && job.cancelled) throw new Error('REPORT_CANCELLED');
    const r = await attempt({ ses, parent, title, tenant, loginHint, client, redirectUri, allowPasskeys, job, quiet });
    if (r.retry) continue;
    return oauth.redeemCode(
      { tenant, clientId: client.clientId, scope: client.scope, redirectUri: r.redirectUri, code: r.code, verifier: r.verifier },
      (u, o) => net.fetch(u, o)
    );
  }
  const err = new Error('REPORT_SIGNIN_REFUSED');
  err.detail = 'Microsoft did not accept the sign-in for this report.';
  throw err;
}

module.exports = { getToken };
