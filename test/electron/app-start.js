'use strict';
// Starts the real app (Electron, with a new empty data folder), sets it up with an app password,
// then opens every page, Ctrl+K and the Add tenant dialog. Any error in the window fails it.
// The screen checks (test/ui) use sample data in a plain browser; this one proves the real app
// loads all of the window's files and works end to end.
// Run: NODE_PATH=<folder with playwright> xvfb-run -a node test/electron/app-start.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const { _electron } = require('playwright');

const ROOT = path.join(__dirname, '..', '..');

(async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'th-start-'));
  const app = await _electron.launch({
    executablePath: require(path.join(ROOT, 'node_modules', 'electron')),
    args: ['--no-sandbox', ROOT],
    env: { ...process.env, XDG_CONFIG_HOME: data, APPDATA: data, TENANTHOP_DISABLE_GPU: '1' },
    timeout: 60000,
  });
  const problems = [];
  const win = await app.firstWindow();
  win.on('pageerror', (e) => problems.push(`error: ${e.message}`));
  win.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text()}`));
  const step = async (name, fn) => {
    try {
      await fn();
      console.log(`ok   ${name}`);
    } catch (e) {
      problems.push(`${name}: ${e.message.split('\n')[0]}`);
      console.log(`FAIL ${name}`);
    }
  };

  await step('setup screen', () => win.waitForSelector('#screen-setup:not([hidden])', { timeout: 30000 }));
  await step('every window file loaded', async () => {
    const missing = await win.evaluate(() => ['api', 'state', 'renderTenantsPage', 'powerShellMenu', 'renderTabs', 'goPage', 'renderTenantPage', 'renderOverview', 'renderReports', 'renderMailCheck', 'renderSettings', 'openPalette', 'refreshState'].filter((n) => {
      try {
        // Indirect eval reads a shared name the way the window's own files see it.
        return typeof (0, eval)(n) === 'undefined';
      } catch {
        return true;
      }
    }));
    if (missing.length) throw new Error(`not defined: ${missing.join(', ')}`);
  });
  await step('set up', async () => {
    await win.check('#setup-use-password');
    await win.fill('#setup-pw1', 'check-password-123');
    await win.fill('#setup-pw2', 'check-password-123');
    await win.click('#setup-form button[type=submit]');
    await win.waitForSelector('#screen-main:not([hidden])', { timeout: 30000 });
  });
  for (const p of ['tenants', 'overview', 'reports', 'mail', 'activity', 'settings'])
    await step(`page ${p}`, async () => {
      await win.click(`.menu [data-go=${p}]`);
      await win.waitForTimeout(300);
    });
  await step('Ctrl+K', async () => {
    await win.keyboard.press('Control+k');
    await win.keyboard.type('billing');
    await win.keyboard.press('Enter');
    await win.waitForSelector('#ov-billing', { timeout: 5000 });
  });
  await step('Add tenant dialog', async () => {
    await win.click('.menu [data-go=tenants]');
    await win.click('#add-tenant');
    await win.waitForSelector('.modal');
    await win.keyboard.press('Escape');
  });
  await win.screenshot({ path: path.join(os.tmpdir(), 'th-start.png') }).catch(() => {});
  await app.close().catch(() => {});
  fs.rmSync(data, { recursive: true, force: true });
  if (problems.length) {
    console.error(`The app had ${problems.length} problem(s):\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    process.exit(1);
  }
  console.log('The app starts and every page opens.');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
