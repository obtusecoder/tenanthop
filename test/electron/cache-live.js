'use strict';
// The real shared page files code against Microsoft's sign-in page. TIMING=before|navigation.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { app, BrowserWindow, session } = require('electron');
const { PageCache, attach } = require(path.join(__dirname, '../../src/pagecache.js'));
const URL = 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=14d82eec-204b-4c2f-b7e8-296a70dab67e&response_type=code&redirect_uri=http%3A%2F%2Flocalhost&scope=openid&prompt=select_account';
const T = process.env.TIMING;
const t0 = Date.now();
const log = (...x) => console.log(`[${process.env.CLOSE} ${Date.now() - t0}ms]`, ...x);
setInterval(() => log('alive'), 3000);
app.whenReady().then(async () => {
  const key = crypto.randomBytes(32);
  const cache = new PageCache({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'pc-')), getKey: () => key });
  for (let round = 1; round <= 2; round++) {
    const ses = session.fromPartition(`r${round}-${Date.now()}`);
    const w = new BrowserWindow({ show: false, webPreferences: { session: ses } });
    const dbg = w.webContents.debugger;
    const orig = dbg.sendCommand.bind(dbg);
    dbg.sendCommand = (m, p) => {
      if (m !== 'Fetch.continueRequest') log('send', m);
      return orig(m, p);
    };
    let off = null;
    if (process.env.CLOSE === 'noattach2' && round === 2) log('round 2 without the cache');
    else if (T !== 'navigation') off = attach(dbg, cache);
    else w.webContents.once('did-start-navigation', () => (off = attach(dbg, cache)));
    log('attached', !!off);
    log(`round ${round} loading`);
    w.loadURL(URL).catch((e) => log('load error', e.message));
    let ok = false;
    for (let i = 0; i < 50 && !ok; i++) {
      await new Promise((r) => setTimeout(r, 500));
      try {
        ok = await w.webContents.executeJavaScript("!!document.querySelector('input[name=loginfmt]')");
      } catch {}
    }
    const st = cache.stats();
    log(`round ${round}: ${ok ? 'EMAIL BOX SHOWN' : 'NOT SHOWN'}; cache ${st.files} files, ${st.hits} hits, ${st.misses} misses`);
    if (process.env.CLOSE === 'detach') {
      if (off) off();
      log('detached');
      w.destroy();
    } else if (process.env.CLOSE === 'disable') {
      try {
        await dbg.sendCommand('Fetch.disable');
        log('fetch disabled');
      } catch (e) {
        log('disable failed', e.message);
      }
      if (off) off();
      await new Promise((r) => setTimeout(r, 200));
      w.destroy();
      log('destroyed');
    } else if (process.env.CLOSE === 'blank') {
      try {
        await dbg.sendCommand('Fetch.disable');
      } catch {}
      if (off) off();
      await w.webContents.loadURL('about:blank').catch(() => {});
      log('blanked');
      w.destroy();
      log('destroyed');
    } else if (process.env.CLOSE === 'keep') {
      /* leave it open */
    } else if (process.env.CLOSE === 'wait') {
      if (off) off();
      w.destroy();
      await new Promise((r) => setTimeout(r, 1500));
      log('waited');
    } else if (process.env.CLOSE === 'close') {
      if (off) off();
      w.webContents.close();
      w.close();
      await new Promise((r) => setTimeout(r, 300));
    } else w.destroy();
    if (!ok) app.exit(1);
  }
  app.exit(0);
});
