'use strict';
// The real shared page files code against Microsoft's sign-in page: three tabs one after another,
// each closed before the next opens, like switching tenants. A hidden window stays open so the
// app doesn't quit when a tab's window closes.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { app, BrowserWindow, session } = require('electron');
const { PageCache, attach } = require(path.join(__dirname, '../../src/pagecache.js'));
const URL = 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=14d82eec-204b-4c2f-b7e8-296a70dab67e&response_type=code&redirect_uri=http%3A%2F%2Flocalhost&scope=openid&prompt=select_account';
const USE = process.env.USE !== 'off';
const t0 = Date.now();
const log = (...x) => console.log(`[cache ${USE ? 'on' : 'off'} ${Date.now() - t0}ms]`, ...x);
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const keepAlive = new BrowserWindow({ show: false });
  const key = crypto.randomBytes(32);
  const cache = new PageCache({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'pc-')), getKey: () => key });
  let failed = false;
  for (let round = 1; round <= 3; round++) {
    const ses = session.fromPartition(`r${round}-${Date.now()}`);
    const w = new BrowserWindow({ show: false, width: 1200, height: 900, webPreferences: { session: ses } });
    const errors = [];
    w.webContents.on('console-message', (e) => e.level === 'error' && errors.push(String(e.message).slice(0, 120)));
    const off = USE ? attach(w.webContents.debugger, cache) : null;
    const t = Date.now();
    w.loadURL(URL).catch((e) => log('load error', e.message));
    let ok = false;
    for (let i = 0; i < 60 && !ok; i++) {
      await new Promise((r) => setTimeout(r, 250));
      try {
        ok = await w.webContents.executeJavaScript("!!document.querySelector('input[name=loginfmt]') && document.querySelector('input[name=loginfmt]').offsetParent !== null");
      } catch {}
    }
    // Type into it, as TenantHop does, to be sure the page works and not only shows.
    let typed = false;
    if (ok) {
      try {
        typed = await w.webContents.executeJavaScript("(()=>{const i=document.querySelector('input[name=loginfmt]');i.focus();i.value='someone@contoso.com';i.dispatchEvent(new Event('input',{bubbles:true}));return i.value==='someone@contoso.com'})()");
      } catch {}
    }
    const st = cache.stats();
    log(`tab ${round}: sign-in page ${ok ? 'shown' : 'NOT SHOWN'} in ${Date.now() - t} ms, ${typed ? 'can type' : 'CANNOT TYPE'}; cache ${st.files} files, ${st.hits} hits${errors.length ? `; page errors: ${errors.slice(0, 2).join(' | ')}` : ''}`);
    if (!ok || !typed) failed = true;
    if (off) off();
    w.destroy();
    await new Promise((r) => setTimeout(r, 300));
  }
  keepAlive.destroy();
  app.exit(failed ? 1 : 0);
});
