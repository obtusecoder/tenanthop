'use strict';
// Which part of request interception freezes Electron? Run with VARIANT=A|B|C|D.
const { app, BrowserWindow, session } = require('electron');
const URL = 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=14d82eec-204b-4c2f-b7e8-296a70dab67e&response_type=code&redirect_uri=http%3A%2F%2Flocalhost&scope=openid&prompt=select_account';
const V = process.env.VARIANT;
const t0 = Date.now();
const log = (...x) => console.log(`[${V} ${Date.now() - t0}ms]`, ...x);
setInterval(() => log('alive'), 3000);
app.whenReady().then(async () => {
  const ses = session.fromPartition(`v-${Date.now()}`);
  const w = new BrowserWindow({ show: false, webPreferences: { session: ses } });
  const dbg = w.webContents.debugger;
  let paused = 0;
  const hook = async () => {
    dbg.attach('1.3');
    dbg.on('message', (_e, method, p) => {
      if (method !== 'Fetch.requestPaused') return;
      paused++;
      dbg.sendCommand('Fetch.continueRequest', { requestId: p.requestId }).catch((e) => log('continue failed', e.message));
    });
    const host = V === 'A' ? 'nothing.invalid' : '*.msauth.net';
    const patterns = [{ urlPattern: `https://${host}/*`, requestStage: 'Request' }];
    if (V === 'C') patterns.push({ urlPattern: `https://${host}/*`, requestStage: 'Response' });
    await dbg.sendCommand('Fetch.enable', { patterns });
    log('enabled', JSON.stringify(patterns));
  };
  if (V !== 'D') await hook();
  else w.webContents.once('did-start-navigation', () => hook().catch((e) => log('hook failed', e.message)));
  log('loading');
  w.loadURL(URL).catch((e) => log('load error', e.message));
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 500));
    let ok = false;
    try {
      ok = await w.webContents.executeJavaScript("!!document.querySelector('input[name=loginfmt]')");
    } catch {}
    if (ok) {
      log(`EMAIL BOX SHOWN, ${paused} requests paused and let through`);
      app.exit(0);
    }
  }
  log(`not shown, ${paused} paused`);
  app.exit(1);
});
