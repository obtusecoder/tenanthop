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

// Real mail check results for made-up domains: Microsoft 365 with no DMARC and no DKIM, and other providers.
async function mailResult() {
  const { checkDomain, fixesText } = require('../../src/mailcheck');
  const recs = {
    'contoso.com': { mx: [{ exchange: 'contoso-com.mail.protection.outlook.com', priority: 0 }], txt: [['v=spf1 include:spf.protection.outlook.com -all']] },
  };
  const get = (kind) => async (n) => (recs[n] && recs[n][kind] ? { ok: true, records: recs[n][kind] } : { ok: false, missing: true });
  const dns = { txt: get('txt'), mx: get('mx'), cname: get('cname') };
  const results = [await checkDomain('contoso.com', dns, { dkim: { enabled: false, selector1: 'selector1-contoso-com._domainkey.contoso.onmicrosoft.com', selector2: 'selector2-contoso-com._domainkey.contoso.onmicrosoft.com' } }), await checkDomain('contoso.com', dns)];
  results[1].domain = 'contoso.co.uk';
  // Other mail providers: records to add, one recommended, and one TenantHop doesn't know.
  const { fakeDns } = require('../mailcheck-fixture');
  for (const d of ['mbo.org.uk', 'tuta.example', 'proton.example', 'gsuite.com', 'isp.example']) results.push(await checkDomain(d, fakeDns()));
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
    await step('palette-backups', async () => {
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
    await step('tenant-page-report-running', async () => {
      const tid = 't1'; // the tenant page opened above
      const fire = async (done) => {
        await page.evaluate(([t, d]) => window.__stub.fire('report:progress', { tenantId: t, name: 'Test', state: 'running', step: 'Phones and tablets', done: d, total: 26 }), [tid, done]);
        await page.waitForTimeout(150);
      };
      await fire(3);
      await fire(17);
      const bar = await page.$('.tpage .tp-job .meter i');
      if (!bar) throw new Error('No progress bar on the tenant page');
      const text = await page.textContent('.tpage .tp-job');
      if (text.includes('<div')) throw new Error('Progress line shows its code');
      if (!text.includes('18 of 26')) throw new Error('Progress line not updated: ' + text);
      await page.evaluate((t) => window.__stub.fire('report:progress', { tenantId: t, state: 'cancelled' }), tid);
    });
    await step('compare', async () => {
      if (!(await page.$('[data-tp-since]'))) throw new Error('No "since" choice on the tenant page');
      await page.$eval('[data-tp-since]', (x) => x.dispatchEvent(new Event('change')));
      await page.waitForSelector('[data-tp-changes] details');
    });
    await step('tidy-plan', () => page.click('[data-tidy]'));
    await closeModal();
    await step('tenant-licences-over-time', async () => {
      await page.waitForSelector('.lh-svg');
      const box = await page.$('.lh-svg');
      await box.scrollIntoViewIfNeeded();
      const b = await box.boundingBox();
      await page.mouse.move(b.x + b.width * 0.3, b.y + b.height / 2);
      if (!(await page.textContent('.lh-tip')).includes('owned')) throw new Error('No tooltip on the licence chart');
      await page.selectOption('[data-lh-pick]', 'Exchange Online (Plan 1)');
      if (!(await page.textContent('.lh')).includes('Owned 10')) throw new Error('Licence chart did not change');
    });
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
    await step('settings-data-check', async () => {
      await page.click('[data-datacheck]');
      await page.waitForSelector('.dc-list li');
      if ((await page.$$('.dc-list li')).length !== 3) throw new Error('Saved data check should list 3 results');
      await closeModal();
    });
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
    await step('mail-check-pdf', async () => {
      await page.click('[data-mail-pdf]');
      await page.waitForSelector('text=PDF saved.');
      const sent = await page.evaluate(() => window.__stub.calls.filter(([n]) => n === 'mail:pdf').pop());
      if (!sent || !sent[1].results.length || !sent[1].source) throw new Error('Save as PDF sent nothing to save');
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
    // Every dialog and page at least once, so none can break unseen.
    await step('page-bin', async () => {
      await page.click('.menu [data-go=tenants]');
      await page.click('#go-bin');
      await page.waitForSelector('text=Old Client Ltd');
    });
    await page.click('.menu [data-go=tenants]');
    await step('add-tenant', () => page.click('#add-tenant'));
    await closeModal();
    await step('edit-tenant', async () => {
      await page.click('.trow[data-id="t1"]');
      await page.click('.dfoot [data-edit]');
    });
    await closeModal();
    await step('delete-tenant', () => page.click('.dfoot [data-delete]')); // straight to the bin, with Undo
    await step('several-selected', async () => {
      await page.click('.trow[data-id="t1"]');
      await page.click('.trow:not([data-id="t1"])', { modifiers: ['Control'] });
      await page.waitForSelector('[data-tags-many]');
    });
    await step('tag-many', () => page.click('[data-tags-many]'));
    await closeModal();
    await step('lookup-many', () => page.click('[data-lookup-many]'));
    await closeModal();
    await step('delete-many-confirm', async () => {
      if (!(await page.$('[data-delete-many]'))) {
        await page.click('.trow[data-id="t1"]');
        await page.click('.trow:not([data-id="t1"])', { modifiers: ['Control'] });
      }
      await page.click('[data-delete-many]');
      await page.waitForSelector('.modal');
    });
    await closeModal();
    await step('choose-account', async () => {
      await page.click('.trow[data-id="t1"]');
      await page.click('.menu [data-go=overview]');
      await page.click('[data-ov-tab=security]');
      await page.click('[data-ov-tenant="t1"]');
      await page.click('[data-tp-open]');
      await page.waitForSelector('.modal');
    });
    await closeModal();
    await step('whats-new', async () => {
      await page.click('.menu [data-go=settings]');
      await page.click('[data-changelog]');
      await page.waitForSelector('.whats-new');
    });
    await closeModal();
    await step('app-password', async () => {
      const set = await page.$('[data-pw-set]');
      if (!set) throw new Error('No "Set an app password" button in Settings');
      await set.click();
      await page.waitForSelector('.modal input[type=password]');
    });
    await closeModal();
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
