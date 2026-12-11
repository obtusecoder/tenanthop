'use strict';
// Screen checks: opens TenantHop's pages in a browser with sample data (test/ui/stub.js) and
// clicks through them in light and dark. Any script error or error message fails the check,
// so a release can't go out with a broken page. Run: node test/ui/smoke.js [screenshot folder]
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');
const { menu } = require('../../src/powershell');
const { WHY } = require('../../src/report/client');

const ROOT = path.join(__dirname, '..', '..');
const PAGE = `file://${path.join(ROOT, 'src', 'renderer', 'index.html')}`;
const shots = process.argv[2] || '';

// A real mail check result for a made-up domain with no DMARC and no DKIM.
async function mailResult() {
  const { checkDomain, fixesText } = require('../../src/mailcheck');
  const recs = {
    'contoso.com': { mx: [{ exchange: 'contoso-com.mail.protection.outlook.com', priority: 0 }], txt: [['v=spf1 include:spf.protection.outlook.com -all']] },
  };
  const get = (kind) => async (n) => (recs[n] && recs[n][kind] ? { ok: true, records: recs[n][kind] } : { ok: false, missing: true });
  const dns = { txt: get('txt'), mx: get('mx'), cname: get('cname') };
  const results = [await checkDomain('contoso.com', dns, { dkim: { enabled: false, selector1: 'selector1-contoso-com._domainkey.contoso.onmicrosoft.com', selector2: 'selector2-contoso-com._domainkey.contoso.onmicrosoft.com' } }), await checkDomain('contoso.com', dns)];
  results[1].domain = 'contoso.co.uk';
  return { results, checkedAt: Date.now(), source: { from: 'tenant', tenantId: 't1', name: 'Contoso Ltd' }, fixesText: fixesText(results) };
}

(async () => {
  const ps = { ...menu(), available: true, platform: 'win32' };
  const stub = fs.readFileSync(path.join(__dirname, 'stub.js'), 'utf8');
  const mail = await mailResult();
  const browser = await chromium.launch();
  const problems = [];
  for (const scheme of ['light', 'dark']) {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, colorScheme: scheme });
    const where = { step: 'start' };
    page.on('pageerror', (e) => problems.push(`${scheme} / ${where.step}: ${e.message}`));
    page.on('console', (m) => m.type() === 'error' && problems.push(`${scheme} / ${where.step}: ${m.text()}`));
    await page.addInitScript(`window.__TH_PSMENU__ = ${JSON.stringify(ps)}; window.__TH_WHY__ = ${JSON.stringify(WHY)}; window.__TH_MAIL__ = ${JSON.stringify(mail)};\n${stub}`);
    const step = async (name, fn) => {
      where.step = name;
      try {
        await fn();
        await page.waitForTimeout(150);
        if (shots) await page.screenshot({ path: path.join(shots, `${scheme}-${name.replace(/[^a-z0-9]+/gi, '-')}.png`) });
      } catch (e) {
        problems.push(`${scheme} / ${name}: ${e.message.split('\n')[0]}`);
      }
    };
    const closeModal = async () => {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(100);
    };
    await step('open', async () => {
      await page.goto(PAGE);
      await page.evaluate(() => localStorage.clear());
      await page.reload();
      await page.waitForSelector('.menu [data-go=overview]');
    });
    await step('todo', () => page.click('.menu [data-go=todo]'));
    await step('todo-filter', async () => {
      await page.fill('.todo-find', 'contoso');
      await page.waitForTimeout(100);
    });
    await step('todo-later', async () => {
      await page.fill('.todo-find', '');
      await page.click('.todo-i [data-todo-mark=later]');
      await page.click('details.todo-hidden summary');
    });
    await step('todo-undo', () => page.click('details.todo-hidden [data-todo-mark=""]'));
    await step('todo-fix', () => page.click('.todo-i [data-todo-act]'));
    await closeModal();
    await step('todo-accept', async () => {
      await page.click('.todo-i [data-todo-accept]');
      await page.click('details.accept summary');
      await page.fill('details.accept [name=note]', 'Known exception');
      await page.click('[data-accept]');
      await page.waitForSelector('.todo-find');
    });
    await step('palette-backups', async () => {
      await page.click('.tab');
      await page.keyboard.press('Control+k');
      await page.keyboard.type('backups');
      await page.keyboard.press('Enter');
      await page.waitForSelector('.menu [data-go=settings].on, #page .section');
    });
    await step('overview', () => page.click('.menu [data-go=overview]'));
    for (const t of ['licences', 'changes', 'money', 'mailboxes', 'security']) await step(`overview-${t}`, () => page.click(`[data-ov-tab=${t}]`));
    await step('overview-renewals-past', async () => {
      await page.click('[data-ov-tab=money]');
      await page.click('details.past-renew summary');
    });
    await step('overview-money-csv', () => page.click('[data-ov-csv]'));
    await closeModal();
    await page.click('[data-ov-tab=security]');
    await step('baseline-detail', () => page.click('[data-ov-cell]'));
    await closeModal();
    await step('licence-prices', async () => {
      await page.click('[data-ov-tab=licences]');
      await page.click('[data-prices]');
    });
    await closeModal();
    await step('run-many', () => page.click('[data-run-many]'));
    await closeModal();
    await step('no-report-list', async () => {
      await page.click('[data-today=never]');
      await page.waitForSelector('.picklist');
    });
    await closeModal();
    await step('tenant-page', async () => {
      await page.click('[data-ov-tab=security]');
      await page.click(`[data-ov-tenant="${(await page.$('[data-ov-tenant="t1"]')) ? 't1' : (await page.getAttribute('[data-ov-tenant]', 'data-ov-tenant'))}"]`);
      await page.waitForSelector('.tpage');
    });
    await step('compare', async () => {
      if (!(await page.$('[data-tp-since]'))) throw new Error('No "since" choice on the tenant page');
      await page.$eval('[data-tp-since]', (x) => x.dispatchEvent(new Event('change')));
      await page.waitForSelector('[data-tp-changes] details');
    });
    await step('tidy-plan', () => page.click('[data-tidy]'));
    await closeModal();
    await step('powershell', () => page.click('[data-tp-ps]'));
    await step('powershell-search', () => page.fill('[data-ps-search]', 'leaver'));
    await step('powershell-by-type', async () => {
      await page.fill('[data-ps-search]', '');
      await page.click('[data-ps-by=type]');
    });
    await step('powershell-job', () => page.click('[data-task=user-leaver]'));
    await closeModal();
    await step('tenants-no-details', async () => {
      await page.click('.menu [data-go=tenants]');
      await page.click('#detail-toggle');
      await page.waitForSelector('.tenants.nodetail');
    });
    await page.click('#detail-toggle');
    for (const p of ['tenants', 'reports', 'mail', 'activity', 'settings']) await step(`page-${p}`, () => page.click(`.menu [data-go=${p}]`));
    await step('backup-bring-back', async () => {
      await page.waitForSelector('[data-bk-parts]');
      await page.click('[data-bk-parts]');
      await page.waitForSelector('.choices');
    });
    await closeModal();
    await step('export-choices', async () => {
      await page.click('[data-export-full]');
      await page.waitForSelector('.choices');
    });
    await closeModal();
    await step('mail-check', async () => {
      await page.click('.menu [data-go=mail]');
      await page.click('#mc-tenant button');
      await page.waitForSelector('.mc-rec');
    });
    await step('tenant-details', async () => {
      await page.click('.menu [data-go=tenants]');
      await page.click('.trow td:nth-child(2)');
    });
    await step('palette', async () => {
      await page.keyboard.press('Control+k');
      await page.keyboard.type('contoso page');
    });
    await closeModal();
    await step('palette-place', async () => {
      await page.keyboard.press('Control+k');
      await page.keyboard.type('billing');
      await page.waitForTimeout(100);
    });
    await step('palette-go', async () => {
      await page.keyboard.press('Enter');
      await page.waitForSelector('#ov-billing');
    });
    await step('shortcuts', async () => {
      await page.click('body', { position: { x: 5, y: 880 } });
      await page.keyboard.press('?');
      await page.waitForSelector('table.keys');
    });
    await closeModal();
    await page.close();
  }
  await browser.close();
  if (problems.length) {
    console.error(`Screen checks found ${problems.length} problem(s):\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    process.exit(1);
  }
  console.log('Screen checks passed (light and dark).');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
