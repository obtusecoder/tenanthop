'use strict';
// Live check of the shared page files against Microsoft's real sign-in page (run in CI with
// Electron): the page must show its email box both when filling the cache and when served from it.
// Usage: electron test/electron/pagecache-live.js <path to pagecache.js>
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { app, BrowserWindow, session } = require('electron');
const { PageCache, attach } = require(path.resolve(process.argv.slice(2).reverse().find((x) => /pagecache\.js$/.test(x)) || path.join(__dirname, '../../src/pagecache.js')));

const URL =
  'https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=14d82eec-204b-4c2f-b7e8-296a70dab67e&response_type=code&redirect_uri=http%3A%2F%2Flocalhost&scope=openid%20profile&prompt=select_account';

async function waitFor(w, js, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      if (await w.webContents.executeJavaScript(js)) return true;
    } catch {
      /* navigating */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

app.whenReady().then(async () => {
  const key = crypto.randomBytes(32);
  const cache = new PageCache({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'pc-live-')), getKey: () => key });
  let failed = false;
  setTimeout(() => {
    console.log('gave up: took over 3 minutes');
    app.exit(2);
  }, 180000);
  // Round 0: no cache at all, to show the check itself works.
  for (let round = 0; round <= 3; round++) {
    const ses = session.fromPartition(`round-${round}-${Date.now()}`);
    const w = new BrowserWindow({ show: false, width: 1200, height: 900, webPreferences: { session: ses } });
    const errors = [];
    w.webContents.on('console-message', (_e, level, message) => level >= 3 && errors.push(message));
    // Log every message and command, to see where it stops.
    const real = w.webContents.debugger;
    const t0 = Date.now();
    const log = (...x) => console.log(`  [${Date.now() - t0} ms]`, ...x);
    const dbg = {
      isAttached: () => real.isAttached(),
      attach: (v) => {
        log('attach');
        return real.attach(v);
      },
      detach: () => real.detach(),
      sendCommand: (m, p) => {
        log('send', m, p && p.requestId ? p.requestId : '');
        return real.sendCommand(m, p).then(
          (r) => {
            log('done', m);
            return r;
          },
          (e) => {
            log('FAILED', m, e.message);
            throw e;
          }
        );
      },
      on: (ev, fn) => real.on(ev, (...a) => {
        if (ev === 'message') log('event', a[1], a[2] && a[2].request ? `${a[2].request.url.slice(0, 80)} ${a[2].responseStatusCode || ''}` : '');
        return fn(...a);
      }),
      once: (ev, fn) => real.once(ev, fn),
      removeListener: () => {},
    };
    const off = round === 0 ? null : attach(round === 1 ? dbg : real, cache);
    const beat = setInterval(() => log('main process alive'), 2000);
    const t = Date.now();
    w.loadURL(URL).catch(() => {});
    console.log(`round ${round}: loading`);
    const ok = await waitFor(w, "!!document.querySelector('input[name=loginfmt]') && getComputedStyle(document.querySelector('input[name=loginfmt]')).display !== 'none'", 30000);
    const st = cache.stats();
    console.log(`round ${round}: email box ${ok ? 'shown' : 'NOT shown'} in ${Date.now() - t} ms; cache ${st.files} files, ${st.hits} hits, ${st.misses} misses${errors.length ? `; page errors: ${errors.slice(0, 3).join(' | ')}` : ''}`);
    clearInterval(beat);
    if (!ok) failed = true;
    if (off) off();
    w.destroy();
  }
  app.exit(failed ? 1 : 0);
});
